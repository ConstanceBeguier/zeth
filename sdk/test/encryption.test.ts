import { expect } from "chai";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";

import {
  ENCRYPTED_NOTE_SIZE,
  FIELD_SIZE,
  MAX_AMOUNT,
  type Note,
  type RecipientKeys,
  bigIntToBytes,
  bytesToBigInt,
  computeCommitment,
  createNote,
  decryptNote,
  deriveEncryptionKeys,
  derivePublicKey,
  deriveRecipientKeys,
  encryptNote,
  generateSecretKey,
  hashEncryptedNote,
  hashEncryptedNotes,
} from "../src/index.ts";

// A user's keys: what the sender needs (pk, encPk) and what the recipient
// needs (pk, encSk, encPk)
function newUser() {
  const sk = generateSecretKey();
  const keys: RecipientKeys = deriveRecipientKeys(sk);
  return { pk: keys.pk, encPk: keys.encPk, keys };
}

// Encrypts `plaintextNote` like encryptNote, but with `associatedCommitment`
// as associated data: what a dishonest sender could publish
function encryptWithCommitment(
  plaintextNote: Note,
  associatedCommitment: bigint,
  recipientEncPk: Uint8Array,
): Uint8Array {
  const ephemeralSk = x25519.utils.randomSecretKey();
  const ephemeralPk = x25519.getPublicKey(ephemeralSk);
  const key = hkdf(
    sha256,
    x25519.getSharedSecret(ephemeralSk, recipientEncPk),
    concatBytes(ephemeralPk, recipientEncPk),
    utf8ToBytes("zeth-note-v1"),
    32,
  );
  const ciphertext = chacha20poly1305(
    key,
    new Uint8Array(12),
    bigIntToBytes(associatedCommitment),
  ).encrypt(
    concatBytes(
      bigIntToBytes(plaintextNote.amount, 8),
      bigIntToBytes(plaintextNote.nonce),
    ),
  );
  return concatBytes(ephemeralPk, ciphertext);
}

describe("encryption", function () {
  describe("encryptNote / decryptNote", function () {
    it("Should decrypt a note encrypted for the recipient", function () {
      const bob = newUser();
      const note = createNote(bob.pk, 70n);

      const encryptedNote = encryptNote(note, bob.encPk);

      expect(encryptedNote.length).to.equal(ENCRYPTED_NOTE_SIZE);
      expect(
        decryptNote(encryptedNote, computeCommitment(note), bob.keys),
      ).to.deep.equal(note);
    });

    it("Should handle amounts of 0 and 2^64 - 1", function () {
      const bob = newUser();
      for (const amount of [0n, MAX_AMOUNT]) {
        const note = createNote(bob.pk, amount);
        const encryptedNote = encryptNote(note, bob.encPk);
        expect(
          decryptNote(encryptedNote, computeCommitment(note), bob.keys),
        ).to.deep.equal(note);
      }
    });

    it("Should give a different result each time, with a new ephemeral key", function () {
      const bob = newUser();
      const note = createNote(bob.pk, 70n);

      const first = encryptNote(note, bob.encPk);
      const second = encryptNote(note, bob.encPk);

      expect(first).to.not.deep.equal(second);
      // The first 32 bytes are the ephemeral public key
      expect(first.slice(0, 32)).to.not.deep.equal(second.slice(0, 32));
      expect(
        decryptNote(second, computeCommitment(note), bob.keys),
      ).to.deep.equal(note);
    });

    it("Should not let another user decrypt the note", function () {
      const bob = newUser();
      const carol = newUser();
      const note = createNote(bob.pk, 70n);

      const encryptedNote = encryptNote(note, bob.encPk);

      expect(
        decryptNote(encryptedNote, computeCommitment(note), carol.keys),
      ).to.equal(null);
    });

    it("Should not decrypt a note next to another commitment", function () {
      // The commitment is the associated data: a ciphertext copied into
      // another transaction, next to another commitment, fails to decrypt
      const bob = newUser();
      const note = createNote(bob.pk, 70n);
      const otherCommitment = computeCommitment(createNote(bob.pk, 70n));

      const encryptedNote = encryptNote(note, bob.encPk);

      expect(decryptNote(encryptedNote, otherCommitment, bob.keys)).to.equal(
        null,
      );
    });

    it("Should reject a decrypted note that does not match the commitment", function () {
      // A dishonest sender encrypts 1000 tokens but publishes the commitment of
      // a 1-token note: the authentication tag is valid, but the note is not
      const bob = newUser();
      const realNote = createNote(bob.pk, 1n);
      const claimedNote = { ...realNote, amount: 1000n };
      const commitment = computeCommitment(realNote);

      const encryptedNote = encryptWithCommitment(
        claimedNote,
        commitment,
        bob.encPk,
      );

      expect(decryptNote(encryptedNote, commitment, bob.keys)).to.equal(null);
    });

    it("Should reject a note decrypted with a wrong public key", function () {
      // The note is for Bob, but the recipient claims another pk: the
      // recomputed commitment differs
      const bob = newUser();
      const note = createNote(bob.pk, 70n);
      const encryptedNote = encryptNote(note, bob.encPk);

      expect(
        decryptNote(encryptedNote, computeCommitment(note), {
          ...bob.keys,
          pk: bob.pk + 1n,
        }),
      ).to.equal(null);
    });

    it("Should derive the recipient keys from the secret key", function () {
      const sk = generateSecretKey();
      const { encSk, encPk } = deriveEncryptionKeys(sk);
      expect(deriveRecipientKeys(sk)).to.deep.equal({
        pk: derivePublicKey(sk),
        encSk,
        encPk,
      });
    });

    it("Should not decrypt with an encryption public key that does not match", function () {
      const bob = newUser();
      const carol = newUser();
      const note = createNote(bob.pk, 70n);
      const encryptedNote = encryptNote(note, bob.encPk);

      expect(
        decryptNote(encryptedNote, computeCommitment(note), {
          ...bob.keys,
          encPk: carol.encPk,
        }),
      ).to.equal(null);
    });

    it("Should reject a tampered encrypted note", function () {
      const bob = newUser();
      const note = createNote(bob.pk, 70n);
      const commitment = computeCommitment(note);
      const encryptedNote = encryptNote(note, bob.encPk);

      for (const index of [0, 40, ENCRYPTED_NOTE_SIZE - 1]) {
        const tampered = encryptedNote.slice();
        tampered[index] = tampered[index]! ^ 0x01;
        expect(decryptNote(tampered, commitment, bob.keys)).to.equal(null);
      }
    });

    it("Should reject an encrypted note of the wrong size", function () {
      const bob = newUser();
      const note = createNote(bob.pk, 70n);
      const commitment = computeCommitment(note);
      const encryptedNote = encryptNote(note, bob.encPk);

      expect(
        decryptNote(encryptedNote.slice(1), commitment, bob.keys),
      ).to.equal(null);
      expect(
        decryptNote(
          concatBytes(encryptedNote, new Uint8Array(1)),
          commitment,
          bob.keys,
        ),
      ).to.equal(null);
      expect(decryptNote(new Uint8Array(), commitment, bob.keys)).to.equal(
        null,
      );
    });

    it("Should reject an invalid ephemeral public key", function () {
      // An all-zero X25519 public key gives an all-zero shared secret
      const bob = newUser();
      const encryptedNote = new Uint8Array(ENCRYPTED_NOTE_SIZE);
      expect(decryptNote(encryptedNote, 1n, bob.keys)).to.equal(null);
    });

    it("Should reject a commitment that is not a field element", function () {
      const bob = newUser();
      const note = createNote(bob.pk, 70n);
      const encryptedNote = encryptNote(note, bob.encPk);

      expect(
        decryptNote(
          encryptedNote,
          computeCommitment(note) + FIELD_SIZE,
          bob.keys,
        ),
      ).to.equal(null);
    });

    it("Should refuse to encrypt an invalid note or for an invalid key", function () {
      const bob = newUser();
      const note = createNote(bob.pk, 70n);

      expect(() =>
        encryptNote({ ...note, amount: MAX_AMOUNT + 1n }, bob.encPk),
      ).to.throw(RangeError);
      expect(() => encryptNote(note, bob.encPk.slice(1))).to.throw(RangeError);
    });
  });

  describe("hashEncryptedNote / hashEncryptedNotes", function () {
    const note0 = new Uint8Array(ENCRYPTED_NOTE_SIZE).fill(1);
    const note1 = new Uint8Array(ENCRYPTED_NOTE_SIZE).fill(2);

    it("Should be keccak256 modulo the field size", function () {
      expect(hashEncryptedNote(note0)).to.equal(
        bytesToBigInt(keccak_256(note0)) % FIELD_SIZE,
      );
      expect(hashEncryptedNotes(note0, note1)).to.equal(
        bytesToBigInt(keccak_256(concatBytes(note0, note1))) % FIELD_SIZE,
      );
    });

    it("Should depend on the order of the notes", function () {
      expect(hashEncryptedNotes(note0, note1)).to.not.equal(
        hashEncryptedNotes(note1, note0),
      );
    });

    it("Should reject encrypted notes of the wrong size", function () {
      // Without this check, (a || x, y) and (a, x || y) would have the same hash
      const bytes = new Uint8Array(2 * ENCRYPTED_NOTE_SIZE);
      expect(() => hashEncryptedNote(bytes.slice(0, 87))).to.throw(RangeError);
      expect(() =>
        hashEncryptedNotes(bytes.slice(0, 89), bytes.slice(89)),
      ).to.throw(RangeError);
    });
  });
});
