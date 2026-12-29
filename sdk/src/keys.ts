// Keys of a Zeth user. A single secret, the spending key `sk`, is enough to
// rebuild everything else:
//   pk    = Poseidon(DS_SK, sk)            public key, owns notes
//   encSk = HKDF-SHA256(sk, ENC_KEY_INFO)  X25519 secret key, decrypts notes
//   encPk = X25519(encSk)                  X25519 public key, encrypts notes
// To receive notes, a user gives their address (pk, encPk).
//
// sk is either random (generateSecretKey), kept by the user as a "zethsk_" text
// (encodeSecretKey), or derived from a signature of a fixed EIP-712 message by
// the user's Ethereum wallet (deriveSecretKeyFromSignature), so that the wallet
// is enough to recover it.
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

/** Order of the secp256k1 group, which ECDSA signatures are computed modulo. */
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

/** Returns the first CHECKSUM_SIZE bytes of SHA-256(payload). */
function checksum(payload: Uint8Array): Uint8Array {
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
  return ADDRESS_PREFIX + bytesToHex(concatBytes(payload, checksum(payload)));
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
  if (bytesToHex(bytes.slice(64)) !== bytesToHex(checksum(payload))) {
    throw new Error("invalid address checksum");
  }
  const pk = bytesToBigInt(payload.slice(0, 32));
  assertPublicKey(pk);
  return { pk, encPk: payload.slice(32) };
}

/**
 * Encodes a secret key as text, so that the user can save it: "zethsk_"
 * followed by the hexadecimal of sk (32 bytes) || checksum (4 bytes). The
 * checksum catches typos and truncated copies. Whoever reads it can spend the
 * user's notes.
 */
export function encodeSecretKey(sk: bigint): string {
  assertSecretKey(sk);
  const payload = bigIntToBytes(sk);
  return (
    SECRET_KEY_PREFIX + bytesToHex(concatBytes(payload, checksum(payload)))
  );
}

/**
 * Decodes a secret key encoded with `encodeSecretKey`. Throws an Error if the
 * prefix, the length, the hexadecimal, the checksum or the key is invalid.
 */
export function decodeSecretKey(text: string): bigint {
  if (!text.startsWith(SECRET_KEY_PREFIX)) {
    throw new Error(`secret key must start with "${SECRET_KEY_PREFIX}"`);
  }
  const hex = text.slice(SECRET_KEY_PREFIX.length);
  if (hex.length !== 2 * (32 + CHECKSUM_SIZE) || !/^[0-9a-f]*$/.test(hex)) {
    throw new Error(
      "secret key must contain 72 lowercase hexadecimal characters",
    );
  }
  const bytes = hexToBytes(hex);
  const payload = bytes.slice(0, 32);
  if (bytesToHex(bytes.slice(32)) !== bytesToHex(checksum(payload))) {
    throw new Error("invalid secret key checksum");
  }
  const sk = bytesToBigInt(payload);
  assertSecretKey(sk);
  return sk;
}

/**
 * Returns the EIP-712 message whose signature by the user's wallet gives their
 * secret key (deriveSecretKeyFromSignature), in the format of viem's
 * `signTypedData` and of `eth_signTypedData_v4`. It depends on the chain, so
 * each chain has its own key, but not on the pool, so that a key survives a
 * redeployment.
 */
export function secretKeyTypedData(chainId: number) {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new RangeError(`invalid chain ID: ${chainId}`);
  }
  return {
    domain: { name: "Zeth", version: "1", chainId },
    types: {
      ZethKey: [{ name: "warning", type: "string" }],
    },
    primaryType: "ZethKey",
    message: {
      warning:
        "Sign this message to derive your Zeth key. Whoever gets this " +
        "signature can spend your private notes: only sign it in the Zeth app.",
    },
  } as const;
}

/**
 * Returns the secret key derived from the wallet's signature of
 * `secretKeyTypedData` (65 bytes r || s || v, as bytes or 0x-prefixed hex):
 * HKDF-SHA256(r || s) reduced modulo FIELD_SIZE.
 *
 * - The signature is as secret as the key: it must never leave the client.
 * - The wallet must sign deterministically (RFC 6979, as MetaMask and hardware
 *   wallets do): check that two signatures are equal before relying on it.
 * - v (0/1 or 27/28 depending on the wallet) is ignored, and s is replaced by
 *   min(s, n - s), so that both forms of the same ECDSA signature give the same
 *   key.
 * - 64 bytes are reduced modulo FIELD_SIZE, which makes the bias negligible.
 *
 * Throws an Error if the signature is not a valid ECDSA signature encoding.
 */
export function deriveSecretKeyFromSignature(
  signature: Uint8Array | string,
): bigint {
  let bytes: Uint8Array;
  if (typeof signature === "string") {
    if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) {
      throw new Error("signature must be 65 bytes of 0x-prefixed hexadecimal");
    }
    bytes = hexToBytes(signature.slice(2));
  } else {
    if (signature.length !== 65) {
      throw new Error("signature must be 65 bytes long");
    }
    bytes = signature;
  }
  const r = bytesToBigInt(bytes.slice(0, 32));
  let s = bytesToBigInt(bytes.slice(32, 64));
  if (r === 0n || r >= SECP256K1_N || s === 0n || s >= SECP256K1_N) {
    throw new Error("invalid ECDSA signature");
  }
  if (s > SECP256K1_N / 2n) {
    s = SECP256K1_N - s;
  }
  const ikm = concatBytes(bigIntToBytes(r), bigIntToBytes(s));
  const sk =
    bytesToBigInt(hkdf(sha256, ikm, undefined, SIGNATURE_KEY_INFO, 64)) %
    FIELD_SIZE;
  // Happens with probability about 2^-254
  if (sk === 0n) {
    throw new Error("the signature gives an invalid secret key");
  }
  return sk;
}
