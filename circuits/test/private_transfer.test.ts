import { expect } from "chai";
import type { WasmTester } from "circom_tester";
import {
  DS_CMT,
  DS_NF,
  DS_SK,
  FIELD_SIZE,
  MAX_AMOUNT,
  MAX_TREE_DEPTH,
  MerkleTree,
  computeCommitment,
  computeNoteNullifier,
  generateSecretKey,
  poseidon2,
  poseidon3,
  poseidon4,
  randomFieldElement,
} from "@zeth/sdk";

import { loadCircuit } from "./helpers.ts";

type Note = { pk: bigint; amount: bigint; nonce: bigint };

// Commitment and nullifier computed without the SDK's checks, so that the tests
// can also build the values the SDK refuses
const commitmentOf = (note: Note) =>
  poseidon4(DS_CMT, note.pk, note.amount, note.nonce);
const nullifierOf = (note: Note, sk: bigint) =>
  poseidon3(DS_NF, commitmentOf(note), sk);

// Circuit inputs to spend `inputs` with `sk` and create `outputs`. The tree has
// `size` leaves, with the inputs at `positions` and random leaves elsewhere
function transferInputs(
  sk: bigint,
  inputs: [Note, Note],
  outputs: [Note, Note],
  { size = 5, positions = [1, 3] } = {},
) {
  const leaves = Array.from({ length: size }, randomFieldElement);
  leaves[positions[0]] = commitmentOf(inputs[0]);
  leaves[positions[1]] = commitmentOf(inputs[1]);
  const tree = new MerkleTree(leaves);
  const proofs = positions.map((position) => tree.generateProof(position));
  return {
    root: tree.root,
    nullifiers: inputs.map((note) => nullifierOf(note, sk)),
    commitments: outputs.map(commitmentOf),
    encryptedNotesHash: randomFieldElement(),
    sk,
    inAmounts: inputs.map((note) => note.amount),
    inNonces: inputs.map((note) => note.nonce),
    inDepths: proofs.map((proof) => BigInt(proof.siblings.length)),
    inIndexes: proofs.map((proof) => BigInt(proof.index)),
    // Padded with zeros to MAX_TREE_DEPTH
    inSiblings: proofs.map((proof) => [
      ...proof.siblings,
      ...Array<bigint>(MAX_TREE_DEPTH - proof.siblings.length).fill(0n),
    ]),
    outPks: outputs.map((note) => note.pk),
    outAmounts: outputs.map((note) => note.amount),
    outNonces: outputs.map((note) => note.nonce),
  };
}
type TransferInputs = ReturnType<typeof transferInputs>;

// Returns whether no witness satisfying the constraints (hence no proof)
// exists for `input`. Typed so that a misspelled signal fails to compile
// instead of being counted as a rejection.
async function isRejected(
  circuit: WasmTester,
  input: TransferInputs,
): Promise<boolean> {
  try {
    const witness = await circuit.calculateWitness(input, true);
    await circuit.checkConstraints(witness);
    return false;
  } catch {
    return true;
  }
}

async function isAccepted(
  circuit: WasmTester,
  input: TransferInputs,
): Promise<boolean> {
  return !(await isRejected(circuit, input));
}

describe("private transfer circuit", function () {
  let circuit: WasmTester;
  const sk = generateSecretKey();
  const pk = poseidon2(DS_SK, sk);
  const bobPk = poseidon2(DS_SK, generateSecretKey());

  // Alice spends 60 + 40 and creates 70 for Bob and 30 for herself
  const note = (owner: bigint, amount: bigint): Note => ({
    pk: owner,
    amount,
    nonce: randomFieldElement(),
  });
  const inputs: [Note, Note] = [note(pk, 60n), note(pk, 40n)];
  const outputs: [Note, Note] = [note(bobPk, 70n), note(pk, 30n)];

  before(async function () {
    circuit = await loadCircuit("../src/private_transfer.circom");
  });

  it("Should accept a valid transfer, with the SDK's commitments and nullifiers", async function () {
    const input = transferInputs(sk, inputs, outputs);
    expect(input.nullifiers).to.deep.equal(
      inputs.map((note) => computeNoteNullifier(note, sk)),
    );
    expect(input.commitments).to.deep.equal(outputs.map(computeCommitment));
    expect(await isAccepted(circuit, input)).to.equal(true);
  });

  it("Should accept inputs at any positions of trees of various sizes", async function () {
    // A LeanIMT has no fixed depth, and a node without a sibling moves up
    // unchanged: the two inputs can have Merkle proofs of different lengths
    for (const [size, positions] of [
      [2, [0, 1]],
      [3, [2, 0]],
      [5, [4, 1]],
      [8, [7, 6]],
      [13, [12, 3]],
    ] as const) {
      const input = transferInputs(sk, inputs, outputs, {
        size,
        positions: [...positions],
      });
      expect(await isAccepted(circuit, input), `${size}`).to.equal(true);
    }
  });

  it("Should accept amounts of 0 and 2^64 - 1", async function () {
    const zero = transferInputs(
      sk,
      [note(pk, 0n), note(pk, 0n)],
      [note(bobPk, 0n), note(pk, 0n)],
    );
    const max = transferInputs(
      sk,
      [note(pk, MAX_AMOUNT), note(pk, MAX_AMOUNT)],
      [note(bobPk, MAX_AMOUNT), note(pk, MAX_AMOUNT)],
    );
    expect(await isAccepted(circuit, zero)).to.equal(true);
    expect(await isAccepted(circuit, max)).to.equal(true);
  });

  describe("rejections", function () {
    let input: TransferInputs;

    beforeEach(function () {
      input = transferInputs(sk, inputs, outputs);
    });

    it("Should reject a root of another tree", async function () {
      expect(
        await isRejected(circuit, { ...input, root: input.root + 1n }),
      ).to.equal(true);
    });

    it("Should reject a nullifier that is not its input's", async function () {
      for (const i of [0, 1]) {
        const nullifiers = [...input.nullifiers];
        nullifiers[i] += 1n;
        expect(
          await isRejected(circuit, { ...input, nullifiers }),
          `${i}`,
        ).to.equal(true);
      }
    });

    it("Should reject a commitment that is not its output's", async function () {
      for (const i of [0, 1]) {
        const commitments = [...input.commitments];
        commitments[i] += 1n;
        expect(
          await isRejected(circuit, { ...input, commitments }),
          `${i}`,
        ).to.equal(true);
      }
    });

    it("Should reject an unbalanced transfer", async function () {
      // Every note is valid, but 60 + 40 != 71 + 30
      expect(
        await isRejected(
          circuit,
          transferInputs(sk, inputs, [note(bobPk, 71n), note(pk, 30n)]),
        ),
      ).to.equal(true);
    });

    it("Should reject a secret key that does not own the inputs", async function () {
      // The nullifiers are computed with the other key, but the inputs'
      // commitments use Alice's public key
      const otherSk = generateSecretKey();
      expect(
        await isRejected(circuit, transferInputs(otherSk, inputs, outputs)),
      ).to.equal(true);
    });

    it("Should reject an input owned by someone else", async function () {
      const bobInput = note(bobPk, 40n);
      expect(
        await isRejected(
          circuit,
          transferInputs(sk, [inputs[0], bobInput], outputs),
        ),
      ).to.equal(true);
    });

    it("Should reject a secret key of 0", async function () {
      // The same transfer, with inputs owned by the key, is accepted with
      // sk = 1: only the sk != 0 constraint rejects it with sk = 0
      for (const [key, accepted] of [
        [1n, true],
        [0n, false],
      ] as const) {
        const owner = poseidon2(DS_SK, key);
        const input = transferInputs(
          key,
          [note(owner, 60n), note(owner, 40n)],
          outputs,
        );
        expect(await isAccepted(circuit, input), `sk = ${key}`).to.equal(
          accepted,
        );
      }
    });

    it("Should reject an output public key of 0", async function () {
      expect(
        await isRejected(
          circuit,
          transferInputs(sk, inputs, [note(0n, 70n), outputs[1]]),
        ),
      ).to.equal(true);
    });

    it("Should reject an input or output amount of 2^64", async function () {
      // Balanced in both cases: only the range checks reject them
      const big = MAX_AMOUNT + 1n;
      expect(
        await isRejected(
          circuit,
          transferInputs(
            sk,
            [note(pk, big), note(pk, 0n)],
            [note(bobPk, MAX_AMOUNT), note(pk, 1n)],
          ),
        ),
      ).to.equal(true);
      expect(
        await isRejected(
          circuit,
          transferInputs(
            sk,
            [note(pk, MAX_AMOUNT), note(pk, 1n)],
            [note(bobPk, big), note(pk, 0n)],
          ),
        ),
      ).to.equal(true);
    });

    it("Should reject a negative output amount", async function () {
      // 60 + 40 = 101 + (p - 1) modulo p: without the range checks, Alice
      // would create a note of 101 out of 100
      expect(
        await isRejected(
          circuit,
          transferInputs(sk, inputs, [
            note(bobPk, 101n),
            note(pk, FIELD_SIZE - 1n),
          ]),
        ),
      ).to.equal(true);
    });

    it("Should reject a wrong sibling", async function () {
      const inSiblings = input.inSiblings.map((siblings) => [...siblings]);
      inSiblings[1][0] += 1n;
      expect(await isRejected(circuit, { ...input, inSiblings })).to.equal(
        true,
      );
    });

    it("Should reject a depth greater than MAX_TREE_DEPTH", async function () {
      // BinaryMerkleRoot returns 0 for such a depth: without the depth check,
      // any note would be in the tree of root 0
      for (const depth of [21n, 31n, 32n]) {
        expect(
          await isRejected(circuit, {
            ...input,
            root: 0n,
            inDepths: [depth, depth],
          }),
          `depth ${depth}`,
        ).to.equal(true);
      }
    });
  });
});
