import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect } from "chai";

import {
  type ProvingArtifacts,
  type ShieldProof,
  type VerificationKey,
  FIELD_SIZE,
  createNote,
  deriveAddress,
  deriveRecipientKeys,
  encryptNote,
  generateSecretKey,
  hashEncryptedNote,
  computeCommitment,
  proveShield,
  toSolidityProof,
  verifyShieldProof,
} from "../src/index.ts";

// Trusted setup files of the circuits
function artifact(file: string): string {
  return fileURLToPath(
    new URL(`../../circuits/artifacts/${file}`, import.meta.url),
  );
}
const SHIELD_WASM = artifact("shield.wasm");
const SHIELD_ZKEY = artifact("shield.zkey");
const DEPOSITOR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

describe("proof", function () {
  const shieldArtifacts: ProvingArtifacts = {
    wasm: SHIELD_WASM,
    zkey: SHIELD_ZKEY,
  };
  const shieldVerificationKey: VerificationKey = JSON.parse(
    readFileSync(artifact("shield.vkey.json"), "utf8"),
  );

  const sk = generateSecretKey();
  const { pk } = deriveAddress(sk);
  const note = createNote(pk, 100n);
  const encryptedNote = encryptNote(note, deriveRecipientKeys(sk).encPk);
  let shield: ShieldProof;

  before(async function () {
    shield = await proveShield(note, encryptedNote, DEPOSITOR, shieldArtifacts);
  });

  after(async function () {
    // snarkjs keeps worker threads alive, which would prevent Mocha from exiting
    await (
      globalThis as { curve_bn128?: { terminate(): Promise<void> } }
    ).curve_bn128?.terminate();
  });

  describe("proveShield", function () {
    it("Should return the public inputs the contract computes", function () {
      expect(shield.publicInputs).to.deep.equal({
        commitment: computeCommitment(note),
        amount: 100n,
        encryptedNoteHash: hashEncryptedNote(encryptedNote),
        depositor: BigInt(DEPOSITOR),
      });
    });

    it("Should accept the artifacts' content instead of their paths", async function () {
      const proof = await proveShield(note, encryptedNote, DEPOSITOR, {
        wasm: readFileSync(SHIELD_WASM),
        zkey: readFileSync(SHIELD_ZKEY),
      });
      expect(await verifyShieldProof(shieldVerificationKey, proof)).to.equal(
        true,
      );
    });

    it("Should reject what the contract rejects", async function () {
      const cases: [Parameters<typeof proveShield>, RegExp][] = [
        [
          [createNote(pk, 0n), encryptedNote, DEPOSITOR, shieldArtifacts],
          /amount must not be 0/,
        ],
        [
          [note, encryptedNote.slice(1), DEPOSITOR, shieldArtifacts],
          /88 bytes/,
        ],
        [
          [note, encryptedNote, "0x1234", shieldArtifacts],
          /invalid depositor address/,
        ],
        [
          [{ ...note, pk: 0n }, encryptedNote, DEPOSITOR, shieldArtifacts],
          /public key/,
        ],
      ];
      for (const [args, message] of cases) {
        let error: unknown;
        try {
          await proveShield(...args);
        } catch (e) {
          error = e;
        }
        expect(error).to.be.instanceOf(RangeError);
        expect((error as Error).message).to.match(message);
      }
    });
  });

  describe("verifyShieldProof", function () {
    it("Should accept a valid proof", async function () {
      expect(await verifyShieldProof(shieldVerificationKey, shield)).to.equal(
        true,
      );
    });

    it("Should reject the proof for any other public input", async function () {
      // Each public input is bound to the proof: in particular, a pending
      // shield cannot be replayed from another address
      for (const name of [
        "commitment",
        "amount",
        "encryptedNoteHash",
        "depositor",
      ] as const) {
        const publicInputs = {
          ...shield.publicInputs,
          [name]: shield.publicInputs[name] + 1n,
        };
        expect(
          await verifyShieldProof(shieldVerificationKey, {
            ...shield,
            publicInputs,
          }),
          name,
        ).to.equal(false);
      }
    });

    it("Should reject a malformed proof", async function () {
      for (const proof of [
        { ...shield.proof, pi_a: ["x"] },
        { ...shield.proof, pi_b: [] },
        {} as typeof shield.proof,
      ]) {
        expect(
          await verifyShieldProof(shieldVerificationKey, { ...shield, proof }),
        ).to.equal(false);
      }
    });

    it("Should reject public inputs that are not field elements", async function () {
      // commitment + FIELD_SIZE is the same field element as commitment
      const publicInputs = {
        ...shield.publicInputs,
        commitment: shield.publicInputs.commitment + FIELD_SIZE,
      };
      expect(
        await verifyShieldProof(shieldVerificationKey, {
          ...shield,
          publicInputs,
        }),
      ).to.equal(false);
    });
  });

  describe("toSolidityProof", function () {
    it("Should swap the coordinates of each element of b", function () {
      const { pi_a, pi_b, pi_c } = shield.proof;
      expect(toSolidityProof(shield.proof)).to.deep.equal({
        a: [BigInt(pi_a[0]), BigInt(pi_a[1])],
        b: [
          [BigInt(pi_b[0][1]), BigInt(pi_b[0][0])],
          [BigInt(pi_b[1][1]), BigInt(pi_b[1][0])],
        ],
        c: [BigInt(pi_c[0]), BigInt(pi_c[1])],
      });
    });
  });
});
