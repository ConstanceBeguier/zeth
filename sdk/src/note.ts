// Notes, commitments and nullifiers. Every function checks its inputs exactly
// like the ShieldedPool contract does: a value the contract would reject is
// rejected here too, before any transaction is sent.
//   cm = Poseidon(DS_CMT, pk, amount, nonce)
//   nf = Poseidon(DS_NF, cm, sk)
import { DS_CMT, DS_NF, MAX_AMOUNT } from "./constants.ts";
import { assertFieldElement, randomFieldElement } from "./field.ts";
import { assertPublicKey, assertSecretKey, derivePublicKey } from "./keys.ts";
import { poseidon3, poseidon4 } from "./poseidon.ts";

/** A note: an amount of tokens owned by a public key. */
export interface Note {
  /** Public key of the owner */
  pk: bigint;
  /** Amount of tokens, at most MAX_AMOUNT (0 is allowed, except for a shield) */
  amount: bigint;
  /** Random field element that makes the commitment unique and hiding */
  nonce: bigint;
}

/** Throws a RangeError unless 0 <= amount <= MAX_AMOUNT. */
export function assertAmount(amount: bigint): void {
  if (amount < 0n || amount > MAX_AMOUNT) {
    throw new RangeError(`amount must be between 0 and 2^64 - 1: ${amount}`);
  }
}

/**
 * Throws a RangeError unless every field of `note` is valid: pk is a non-zero
 * field element, amount is at most MAX_AMOUNT and nonce is a field element.
 * Without these checks, a note of amount a could also be spent as a note of
 * amount a + p (Poseidon works modulo p), creating tokens out of nothing.
 */
export function assertNote(note: Note): void {
  assertPublicKey(note.pk);
  assertAmount(note.amount);
  assertFieldElement(note.nonce, "nonce");
}

/** Returns a new note of `amount` tokens for `pk`, with a fresh random nonce. */
export function createNote(pk: bigint, amount: bigint): Note {
  const note = { pk, amount, nonce: randomFieldElement() };
  assertNote(note);
  return note;
}

/** Returns the commitment of `note`: Poseidon(DS_CMT, pk, amount, nonce). */
export function computeCommitment(note: Note): bigint {
  assertNote(note);
  return poseidon4(DS_CMT, note.pk, note.amount, note.nonce);
}

/**
 * Returns the nullifier of the note with commitment `commitment`, owned by
 * `sk`: Poseidon(DS_NF, commitment, sk). Only the owner can compute it.
 */
export function computeNullifier(commitment: bigint, sk: bigint): bigint {
  assertFieldElement(commitment, "commitment");
  assertSecretKey(sk);
  return poseidon3(DS_NF, commitment, sk);
}

/**
 * Returns the nullifier of `note`, after checking that `sk` owns it, as the
 * contract does before spending a note. Throws an Error if `sk` is not the
 * owner's secret key.
 */
export function computeNoteNullifier(note: Note, sk: bigint): bigint {
  if (derivePublicKey(sk) !== note.pk) {
    throw new Error("the secret key does not own this note");
  }
  return computeNullifier(computeCommitment(note), sk);
}
