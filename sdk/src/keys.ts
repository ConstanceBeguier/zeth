// Keys of a Zeth user. A single secret, the spending key `sk`, is enough to
// rebuild everything else:
//   pk    = Poseidon(DS_SK, sk)            public key, owns notes
//   encSk = HKDF-SHA256(sk, ENC_KEY_INFO)  X25519 secret key, decrypts notes
//   encPk = X25519(encSk)                  X25519 public key, encrypts notes
// To receive notes, a user gives their address (pk, encPk).
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";

import { DS_SK, FIELD_SIZE } from "./constants.ts";
import { bigIntToBytes, bytesToBigInt, randomFieldElement } from "./field.ts";
import { poseidon2 } from "./poseidon.ts";

/** HKDF context string for the encryption secret key, versioned. */
const ENC_KEY_INFO = utf8ToBytes("zeth-enc-key-v1");

/** Prefix of an encoded address. */
export const ADDRESS_PREFIX = "zeth_";

/** Size in bytes of an address checksum. */
const CHECKSUM_SIZE = 4;

/** X25519 key pair used to encrypt and decrypt notes. */
export interface EncryptionKeys {
  /** X25519 secret key (32 bytes) */
  encSk: Uint8Array;
  /** X25519 public key (32 bytes) */
  encPk: Uint8Array;
}

/** What a user gives to receive notes. */
export interface Address {
  /** Public key owning the notes: Poseidon(DS_SK, sk) */
  pk: bigint;
  /** X25519 public key used to encrypt the notes (32 bytes) */
  encPk: Uint8Array;
}

/**
 * Throws a RangeError unless `sk` is a valid secret key: a non-zero field
 * element, as required by the contract. 0 is rejected because it is the typical
 * value of an uninitialized key.
 */
export function assertSecretKey(sk: bigint): void {
  if (sk === 0n || sk < 0n || sk >= FIELD_SIZE) {
    throw new RangeError("secret key must be a non-zero field element");
  }
}

/**
 * Throws a RangeError unless `pk` is a valid public key: a non-zero field
 * element, as required by the contract.
 */
export function assertPublicKey(pk: bigint): void {
  if (pk === 0n || pk < 0n || pk >= FIELD_SIZE) {
    throw new RangeError("public key must be a non-zero field element");
  }
}

/** Returns a new random secret key: a uniformly random non-zero field element. */
export function generateSecretKey(): bigint {
  for (;;) {
    const sk = randomFieldElement();
    if (sk !== 0n) {
      return sk;
    }
  }
}

/** Returns the public key of `sk`: Poseidon(DS_SK, sk). */
export function derivePublicKey(sk: bigint): bigint {
  assertSecretKey(sk);
  return poseidon2(DS_SK, sk);
}

/**
 * Returns the X25519 key pair of `sk`, derived with HKDF-SHA256. It is
 * deterministic: the same `sk` always gives the same keys.
 */
export function deriveEncryptionKeys(sk: bigint): EncryptionKeys {
  assertSecretKey(sk);
  const encSk = hkdf(sha256, bigIntToBytes(sk), undefined, ENC_KEY_INFO, 32);
  return { encSk, encPk: x25519.getPublicKey(encSk) };
}

/** Returns the address of `sk`: its public key and its X25519 public key. */
export function deriveAddress(sk: bigint): Address {
  return { pk: derivePublicKey(sk), encPk: deriveEncryptionKeys(sk).encPk };
}

/** Returns the first CHECKSUM_SIZE bytes of SHA-256(pk || encPk). */
function addressChecksum(payload: Uint8Array): Uint8Array {
  return sha256(payload).slice(0, CHECKSUM_SIZE);
}

/**
 * Encodes an address as text: "zeth_" followed by the hexadecimal of
 * pk (32 bytes) || encPk (32 bytes) || checksum (4 bytes). The checksum catches
 * typos and truncated copies.
 */
export function encodeAddress(address: Address): string {
  assertPublicKey(address.pk);
  if (address.encPk.length !== 32) {
    throw new RangeError("encryption public key must be 32 bytes long");
  }
  const payload = concatBytes(bigIntToBytes(address.pk), address.encPk);
  return (
    ADDRESS_PREFIX + bytesToHex(concatBytes(payload, addressChecksum(payload)))
  );
}

/**
 * Decodes an address encoded with `encodeAddress`. Throws an Error if the
 * prefix, the length, the hexadecimal, the checksum or the public key is
 * invalid.
 */
export function decodeAddress(text: string): Address {
  if (!text.startsWith(ADDRESS_PREFIX)) {
    throw new Error(`address must start with "${ADDRESS_PREFIX}"`);
  }
  const hex = text.slice(ADDRESS_PREFIX.length);
  if (hex.length !== 2 * (64 + CHECKSUM_SIZE) || !/^[0-9a-f]*$/.test(hex)) {
    throw new Error(
      "address must contain 136 lowercase hexadecimal characters",
    );
  }
  const bytes = hexToBytes(hex);
  const payload = bytes.slice(0, 64);
  const checksum = bytes.slice(64);
  if (bytesToHex(checksum) !== bytesToHex(addressChecksum(payload))) {
    throw new Error("invalid address checksum");
  }
  const pk = bytesToBigInt(payload.slice(0, 32));
  assertPublicKey(pk);
  return { pk, encPk: payload.slice(32) };
}
