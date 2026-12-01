import { expect } from "chai";

import {
  DS_CMT,
  DS_NF,
  FIELD_SIZE,
  MAX_AMOUNT,
  computeCommitment,
  computeNoteNullifier,
  computeNullifier,
  createNote,
  derivePublicKey,
  generateSecretKey,
  isFieldElement,
  poseidon3,
  poseidon4,
} from "../src/index.ts";

// Reference values computed with circomlibjs, for sk = 7. The nullifier is
// also the value the contract returns (computeNullifier).
const SK = 7n;
const PK =
  2324422178138999802353597641701330110253732970029014650284828039388354214723n;
const NOTE = { pk: PK, amount: 60n, nonce: 1n };
const COMMITMENT =
  14244208382025607737609666052533947093205319898735297409856196551418493084590n;
const NULLIFIER =
  4912969773561251031963156869294686216179244043952166803282358024432376367256n;

describe("note", function () {
  describe("createNote", function () {
    it("Should create a note with a random nonce", function () {
      const pk = derivePublicKey(generateSecretKey());
      const note = createNote(pk, 100n);

      expect(note.pk).to.equal(pk);
      expect(note.amount).to.equal(100n);
      expect(isFieldElement(note.nonce)).to.equal(true);
      expect(createNote(pk, 100n).nonce).to.not.equal(note.nonce);
    });

    it("Should allow amounts of 0 and 2^64 - 1", function () {
      expect(createNote(PK, 0n).amount).to.equal(0n);
      expect(createNote(PK, MAX_AMOUNT).amount).to.equal(MAX_AMOUNT);
    });

    it("Should reject an invalid public key", function () {
      expect(() => createNote(0n, 100n)).to.throw(RangeError);
      expect(() => createNote(FIELD_SIZE, 100n)).to.throw(RangeError);
    });

    it("Should reject an invalid amount", function () {
      expect(() => createNote(PK, MAX_AMOUNT + 1n)).to.throw(RangeError);
      expect(() => createNote(PK, -1n)).to.throw(RangeError);
    });
  });

  describe("computeCommitment", function () {
    it("Should match the value computed with circomlibjs", function () {
      expect(computeCommitment(NOTE)).to.equal(COMMITMENT);
    });

    it("Should be Poseidon(DS_CMT, pk, amount, nonce)", function () {
      const note = createNote(PK, 42n);
      expect(computeCommitment(note)).to.equal(
        poseidon4(DS_CMT, note.pk, note.amount, note.nonce),
      );
    });

    it("Should change with each field of the note", function () {
      const commitment = computeCommitment(NOTE);
      expect(computeCommitment({ ...NOTE, pk: PK + 1n })).to.not.equal(
        commitment,
      );
      expect(computeCommitment({ ...NOTE, amount: 61n })).to.not.equal(
        commitment,
      );
      expect(computeCommitment({ ...NOTE, nonce: 2n })).to.not.equal(
        commitment,
      );
    });

    it("Should reject a public key of 0 or not smaller than the field size", function () {
      expect(() => computeCommitment({ ...NOTE, pk: 0n })).to.throw(RangeError);
      expect(() => computeCommitment({ ...NOTE, pk: FIELD_SIZE })).to.throw(
        RangeError,
      );
    });

    it("Should reject amount + p, which would have the same commitment", function () {
      // Without this check, a note of 60 could be spent as a note of 60 + p
      expect(() =>
        computeCommitment({ ...NOTE, amount: 60n + FIELD_SIZE }),
      ).to.throw(RangeError);
      expect(() =>
        computeCommitment({ ...NOTE, amount: MAX_AMOUNT + 1n }),
      ).to.throw(RangeError);
    });

    it("Should reject nonce + p, which would have the same commitment", function () {
      expect(() =>
        computeCommitment({ ...NOTE, nonce: 1n + FIELD_SIZE }),
      ).to.throw(RangeError, "nonce");
    });
  });

  describe("computeNullifier", function () {
    it("Should match the value computed with circomlibjs and the contract", function () {
      expect(computeNullifier(COMMITMENT, SK)).to.equal(NULLIFIER);
    });

    it("Should be Poseidon(DS_NF, commitment, sk)", function () {
      expect(computeNullifier(COMMITMENT, SK)).to.equal(
        poseidon3(DS_NF, COMMITMENT, SK),
      );
    });

    it("Should differ from the commitment and between notes", function () {
      expect(NULLIFIER).to.not.equal(COMMITMENT);
      expect(computeNullifier(COMMITMENT + 1n, SK)).to.not.equal(NULLIFIER);
    });

    it("Should depend on the secret key", function () {
      expect(computeNullifier(COMMITMENT, SK + 1n)).to.not.equal(NULLIFIER);
    });

    it("Should reject an invalid secret key", function () {
      expect(() => computeNullifier(COMMITMENT, 0n)).to.throw(RangeError);
      expect(() => computeNullifier(COMMITMENT, FIELD_SIZE)).to.throw(
        RangeError,
      );
    });

    it("Should reject commitment + p, which would give the same nullifier", function () {
      expect(() => computeNullifier(COMMITMENT + FIELD_SIZE, SK)).to.throw(
        RangeError,
        "commitment",
      );
    });
  });

  describe("computeNoteNullifier", function () {
    it("Should return the nullifier of a note owned by the secret key", function () {
      expect(computeNoteNullifier(NOTE, SK)).to.equal(NULLIFIER);
    });

    it("Should reject a secret key that does not own the note", function () {
      expect(() => computeNoteNullifier(NOTE, SK + 1n)).to.throw(
        "does not own this note",
      );
    });
  });
});
