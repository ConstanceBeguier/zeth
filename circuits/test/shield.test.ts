import { expect } from "chai";
import type { WasmTester } from "circom_tester";
import {
  DS_CMT,
  FIELD_SIZE,
  MAX_AMOUNT,
  computeCommitment,
  createNote,
  derivePublicKey,
  generateSecretKey,
  poseidon4,
  randomFieldElement,
} from "@zeth/sdk";

import { loadCircuit } from "./helpers.ts";

// Circuit inputs for `note`. The encrypted note hash and depositor are arbitrary
function shieldInputs(note: { pk: bigint; amount: bigint; nonce: bigint }) {
  return {
    commitment: computeCommitment(note),
    amount: note.amount,
    encryptedNoteHash: randomFieldElement(),
    depositor: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266n,
    pk: note.pk,
    nonce: note.nonce,
  };
}

type ShieldInputs = ReturnType<typeof shieldInputs>;

// Returns whether no witness satisfying the constraints (hence no proof)
// exists for `input`. Typed so that a misspelled signal fails to compile
// instead of being counted as a rejection.
async function isRejected(
  circuit: WasmTester,
  input: ShieldInputs,
): Promise<boolean> {
  try {
    const witness = await circuit.calculateWitness(input, true);
    await circuit.checkConstraints(witness);
    return false;
  } catch {
    return true;
  }
}

describe("shield circuit", function () {
  let circuit: WasmTester;
  const pk = derivePublicKey(generateSecretKey());

  before(async function () {
    circuit = await loadCircuit("../src/shield.circom");
  });

  it("Should be compiled over the field of the contract and the SDK", async function () {
    expect(circuit.witnessCalculator.prime).to.equal(FIELD_SIZE);
  });

  it("Should work modulo the field size", async function () {
    // nonce + FIELD_SIZE is reduced to nonce
    const input = shieldInputs(createNote(pk, 100n));
    const witness = await circuit.calculateWitness(
      { ...input, nonce: input.nonce + FIELD_SIZE },
      true,
    );
    await circuit.checkConstraints(witness);
  });

  it("Should accept a note whose commitment matches the SDK", async function () {
    // Also checks circomlib's Poseidon and DS_CMT against the SDK
    const witness = await circuit.calculateWitness(
      shieldInputs(createNote(pk, 100n)),
      true,
    );
    await circuit.checkConstraints(witness);
  });

  it("Should accept amounts of 0 and 2^64 - 1", async function () {
    for (const amount of [0n, MAX_AMOUNT]) {
      const witness = await circuit.calculateWitness(
        shieldInputs(createNote(pk, amount)),
        true,
      );
      await circuit.checkConstraints(witness);
    }
  });

  it("Should reject a commitment that does not match the note", async function () {
    const input = shieldInputs(createNote(pk, 100n));
    expect(
      await isRejected(circuit, {
        ...input,
        commitment: input.commitment + 1n,
      }),
    ).to.equal(true);
  });

  it("Should reject a public amount that is not the note's amount", async function () {
    const input = shieldInputs(createNote(pk, 100n));
    expect(await isRejected(circuit, { ...input, amount: 101n })).to.equal(
      true,
    );
  });

  it("Should reject a wrong nonce or public key", async function () {
    const input = shieldInputs(createNote(pk, 100n));
    expect(
      await isRejected(circuit, { ...input, nonce: input.nonce + 1n }),
    ).to.equal(true);
    expect(await isRejected(circuit, { ...input, pk: input.pk + 1n })).to.equal(
      true,
    );
  });

  it("Should reject a public key of 0", async function () {
    // The SDK refuses pk = 0
    const input = {
      ...shieldInputs(createNote(pk, 100n)),
      pk: 0n,
      nonce: 1n,
      commitment: poseidon4(DS_CMT, 0n, 100n, 1n),
    };
    expect(await isRejected(circuit, input)).to.equal(true);
  });

  it("Should reject an amount of 2^64", async function () {
    // The SDK refuses this amount
    const amount = MAX_AMOUNT + 1n;
    const input = {
      ...shieldInputs(createNote(pk, 100n)),
      amount,
      nonce: 1n,
      commitment: poseidon4(DS_CMT, pk, amount, 1n),
    };
    expect(await isRejected(circuit, input)).to.equal(true);
  });
});
