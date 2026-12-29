// Keys of a Zeth user. A single secret, the spending key `sk`, is enough to
// rebuild everything else:
//   pk    = Poseidon(DS_SK, sk)            public key, owns notes
//   encSk = HKDF-SHA256(sk, ENC_KEY_INFO)  X25519 secret key, decrypts notes
//   encPk = X25519(encSk)                  X25519 public key, encrypts notes
// To receive notes, a user gives their address (pk, encPk).
// sk is random or derived from a wallet signature (see docs/concepts/keys.md).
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

/** Prefix of an encoded secret key. */
export const SECRET_KEY_PREFIX = "zethsk_";

/** Size in bytes of the checksum of an encoded address or secret key. */
const CHECKSUM_SIZE = 4;

/** HKDF context string for a secret key derived from a signature, versioned. */
const SIGNATURE_KEY_INFO = utf8ToBytes("zeth-sk-v1");

/** Order of the secp256k1 group. */
const SECP256K1_N =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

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

/** Returns a uniformly random non-zero field element. */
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

// "<prefix>" followed by the hexadecimal of payload || checksum, where the
// checksum (first bytes of SHA-256) catches typos and truncated copies
function encodeChecked(prefix: string, payload: Uint8Array): string {
  const checksum = sha256(payload).slice(0, CHECKSUM_SIZE);
  return prefix + bytesToHex(concatBytes(payload, checksum));
}

// Returns the `size`-byte payload of a text written by encodeChecked
function decodeChecked(
  text: string,
  prefix: string,
  size: number,
  name: string,
): Uint8Array {
  if (!text.startsWith(prefix)) {
    throw new Error(`${name} must start with "${prefix}"`);
  }
  const hex = text.slice(prefix.length);
  const length = 2 * (size + CHECKSUM_SIZE);
  if (hex.length !== length || !/^[0-9a-f]*$/.test(hex)) {
    throw new Error(
      `${name} must contain ${length} lowercase hexadecimal characters`,
    );
  }
  const payload = hexToBytes(hex).slice(0, size);
  if (encodeChecked(prefix, payload) !== text) {
    throw new Error(`invalid ${name} checksum`);
  }
  return payload;
}

/** Encodes an address as text: "zeth_" and hex(pk || encPk || checksum). */
export function encodeAddress(address: Address): string {
  assertPublicKey(address.pk);
  if (address.encPk.length !== 32) {
    throw new RangeError("encryption public key must be 32 bytes long");
  }
  return encodeChecked(
    ADDRESS_PREFIX,
    concatBytes(bigIntToBytes(address.pk), address.encPk),
  );
}

/** Decodes an address written by encodeAddress. Throws an Error if invalid. */
export function decodeAddress(text: string): Address {
  const payload = decodeChecked(text, ADDRESS_PREFIX, 64, "address");
  const pk = bytesToBigInt(payload.slice(0, 32));
  assertPublicKey(pk);
  return { pk, encPk: payload.slice(32) };
}

/** Encodes a key for the user to save: "zethsk_" and hex(sk || checksum). */
export function encodeSecretKey(sk: bigint): string {
  assertSecretKey(sk);
  return encodeChecked(SECRET_KEY_PREFIX, bigIntToBytes(sk));
}

/** Decodes a key written by encodeSecretKey. Throws an Error if invalid. */
export function decodeSecretKey(text: string): bigint {
  const sk = bytesToBigInt(
    decodeChecked(text, SECRET_KEY_PREFIX, 32, "secret key"),
  );
  assertSecretKey(sk);
  return sk;
}

/**
 * EIP-712 message that the wallet signs to derive the secret key, in viem's
 * `signTypedData` format. Each chain has its own key.
 */
export function secretKeyTypedData(chainId: number) {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new RangeError(`invalid chain ID: ${chainId}`);
  }
  return {
    domain: { name: "Zeth", version: "1", chainId },
    types: { ZethKey: [{ name: "warning", type: "string" }] },
    primaryType: "ZethKey",
    message: {
      warning:
        "Sign this message to derive your Zeth key. Whoever gets this " +
        "signature can spend your private notes: only sign it in the Zeth app.",
    },
  } as const;
}

/**
 * Derives the secret key from the wallet's signature of secretKeyTypedData
 * (0x-prefixed r || s || v), as specified in docs/concepts/keys.md. The
 * signature is as secret as the key.
 */
export function deriveSecretKeyFromSignature(signature: string): bigint {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new Error("signature must be 65 bytes of 0x-prefixed hexadecimal");
  }
  const bytes = hexToBytes(signature.slice(2));
  const r = bytesToBigInt(bytes.slice(0, 32));
  let s = bytesToBigInt(bytes.slice(32, 64));
  if (r === 0n || r >= SECP256K1_N || s === 0n || s >= SECP256K1_N) {
    throw new Error("invalid ECDSA signature");
  }
  // Both forms of the same ECDSA signature give the same key
  if (s > SECP256K1_N / 2n) s = SECP256K1_N - s;
  const ikm = concatBytes(bigIntToBytes(r), bigIntToBytes(s));
  const sk =
    bytesToBigInt(hkdf(sha256, ikm, undefined, SIGNATURE_KEY_INFO, 64)) %
    FIELD_SIZE;
  // Probability about 2^-254
  if (sk === 0n) throw new Error("the signature gives an invalid secret key");
  return sk;
}
