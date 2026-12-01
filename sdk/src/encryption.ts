// Encryption of notes (ECIES): X25519 + HKDF-SHA256 + ChaCha20-Poly1305.
//
// An encrypted note is 88 bytes:
//   epk (32) || ChaCha20-Poly1305(amount (8) || nonce (32)) || tag (16)
// where epk is a fresh ephemeral X25519 public key. The recipient's public key
// pk is not encrypted: the recipient knows it.
//
// - A new ephemeral key is drawn for every note, so every note has its own
//   symmetric key. This is what makes the fixed ChaCha20-Poly1305 nonce safe:
//   reusing a key with the same nonce would let anyone combine the ciphertexts.
// - The note's commitment is the associated data: a ciphertext copied next to
//   another commitment fails to decrypt.
// - After decrypting, the recipient checks that the note matches the commitment.
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";

import { ENCRYPTED_NOTE_SIZE, FIELD_SIZE } from "./constants.ts";
import { bigIntToBytes, bytesToBigInt } from "./field.ts";
import { deriveEncryptionKeys, derivePublicKey } from "./keys.ts";
import { type Note, computeCommitment } from "./note.ts";

/** HKDF context string for the symmetric key of a note, versioned. */
const NOTE_KEY_INFO = utf8ToBytes("zeth-note-v1");

/** ChaCha20-Poly1305 nonce: fixed, since every note has its own key. */
const CIPHER_NONCE = new Uint8Array(12);

/** What a recipient needs to decrypt the notes sent to them. */
export interface RecipientKeys {
  /** Public key owning the notes: Poseidon(DS_SK, sk) */
  pk: bigint;
  /** X25519 secret key (32 bytes), from deriveEncryptionKeys */
  encSk: Uint8Array;
  /**
   * X25519 public key (32 bytes) matching encSk. Kept here so that scanning
   * notes does not recompute it for every note
   */
  encPk: Uint8Array;
}

/** Returns the keys a recipient needs to decrypt their notes, derived from `sk`. */
export function deriveRecipientKeys(sk: bigint): RecipientKeys {
  return { pk: derivePublicKey(sk), ...deriveEncryptionKeys(sk) };
}

/** Derives the symmetric key of a note from the X25519 shared secret. */
function noteKey(
  sharedSecret: Uint8Array,
  ephemeralPk: Uint8Array,
  recipientEncPk: Uint8Array,
): Uint8Array {
  return hkdf(
    sha256,
    sharedSecret,
    concatBytes(ephemeralPk, recipientEncPk),
    NOTE_KEY_INFO,
    32,
  );
}

/**
 * Encrypts the amount and nonce of `note` for the owner of `recipientEncPk`.
 * Returns ENCRYPTED_NOTE_SIZE bytes. Every call draws a new ephemeral key, so
 * encrypting the same note twice gives two different results.
 */
export function encryptNote(
  note: Note,
  recipientEncPk: Uint8Array,
): Uint8Array {
  if (recipientEncPk.length !== 32) {
    throw new RangeError("encryption public key must be 32 bytes long");
  }
  const commitment = computeCommitment(note);
  const ephemeralSk = x25519.utils.randomSecretKey();
  const ephemeralPk = x25519.getPublicKey(ephemeralSk);
  const key = noteKey(
    x25519.getSharedSecret(ephemeralSk, recipientEncPk),
    ephemeralPk,
    recipientEncPk,
  );
  const plaintext = concatBytes(
    bigIntToBytes(note.amount, 8),
    bigIntToBytes(note.nonce),
  );
  const ciphertext = chacha20poly1305(
    key,
    CIPHER_NONCE,
    bigIntToBytes(commitment),
  ).encrypt(plaintext);
  return concatBytes(ephemeralPk, ciphertext);
}

/**
 * Tries to decrypt `encryptedNote`, published with `commitment`, with the
 * recipient's keys. Returns the note if it is for this recipient and matches
 * the commitment, and null otherwise: wrong size, invalid ephemeral key, note
 * for someone else (wrong authentication tag), or a decrypted note whose
 * commitment differs. `recipient.encPk` must match `recipient.encSk`
 * (use deriveRecipientKeys): otherwise every note decrypts to null.
 */
export function decryptNote(
  encryptedNote: Uint8Array,
  commitment: bigint,
  recipient: RecipientKeys,
): Note | null {
  if (encryptedNote.length !== ENCRYPTED_NOTE_SIZE) {
    return null;
  }
  if (commitment < 0n || commitment >= FIELD_SIZE) {
    return null;
  }
  const ephemeralPk = encryptedNote.slice(0, 32);
  let plaintext: Uint8Array;
  try {
    const key = noteKey(
      x25519.getSharedSecret(recipient.encSk, ephemeralPk),
      ephemeralPk,
      recipient.encPk,
    );
    plaintext = chacha20poly1305(
      key,
      CIPHER_NONCE,
      bigIntToBytes(commitment),
    ).decrypt(encryptedNote.slice(32));
  } catch {
    // Invalid ephemeral key, or wrong authentication tag: not for us
    return null;
  }
  const note = {
    pk: recipient.pk,
    amount: bytesToBigInt(plaintext.slice(0, 8)),
    nonce: bytesToBigInt(plaintext.slice(8)),
  };
  try {
    // Without this check, a past encrypted note copied into a new transaction
    // (with its commitment as associated data) would look like a new payment
    return computeCommitment(note) === commitment ? note : null;
  } catch {
    return null;
  }
}

/** Throws a RangeError unless `encryptedNote` is ENCRYPTED_NOTE_SIZE bytes long. */
function assertEncryptedNoteSize(encryptedNote: Uint8Array): void {
  if (encryptedNote.length !== ENCRYPTED_NOTE_SIZE) {
    throw new RangeError(
      `encrypted note must be ${ENCRYPTED_NOTE_SIZE} bytes long: ${encryptedNote.length}`,
    );
  }
}

/**
 * Returns the hash of a shield's encrypted note, as the contract computes it:
 * keccak256(encryptedNote) mod p. It is a public input of the shield proof.
 */
export function hashEncryptedNote(encryptedNote: Uint8Array): bigint {
  assertEncryptedNoteSize(encryptedNote);
  return bytesToBigInt(keccak_256(encryptedNote)) % FIELD_SIZE;
}

/**
 * Returns the hash of a transfer's two encrypted notes, as the contract
 * computes it: keccak256(encryptedNote0 || encryptedNote1) mod p. It is a
 * public input of the transfer proof. Both notes must be 88 bytes long, since
 * they are concatenated without their lengths.
 */
export function hashEncryptedNotes(
  encryptedNote0: Uint8Array,
  encryptedNote1: Uint8Array,
): bigint {
  assertEncryptedNoteSize(encryptedNote0);
  assertEncryptedNoteSize(encryptedNote1);
  return (
    bytesToBigInt(keccak_256(concatBytes(encryptedNote0, encryptedNote1))) %
    FIELD_SIZE
  );
}
