import { FIELD_SIZE } from "./constants.ts";

/** Returns whether `value` is an element of the BN254 scalar field (0 <= value < p). */
export function isFieldElement(value: bigint): boolean {
  return value >= 0n && value < FIELD_SIZE;
}

/**
 * Throws a RangeError unless `value` is an element of the BN254 scalar field.
 * @param name Name of the value, used in the error message
 */
export function assertFieldElement(value: bigint, name = "value"): void {
  if (!isFieldElement(value)) {
    throw new RangeError(`${name} is not a field element: ${value}`);
  }
}

/**
 * Returns a uniformly random field element, drawn with the platform's
 * cryptographically secure random generator (Node.js and browsers).
 *
 * Uses rejection sampling: draws 254 random bits (p < 2^254) and starts again
 * when the value is not smaller than p. Reducing a random number modulo p
 * instead would make small values slightly more likely.
 */
export function randomFieldElement(): bigint {
  for (;;) {
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    // Keep 254 bits: clear the 2 highest bits of the first (big-endian) byte
    bytes[0] &= 0x3f;
    const value = bytesToBigInt(bytes);
    if (value < FIELD_SIZE) {
      return value;
    }
  }
}

/** Converts big-endian bytes to a non-negative bigint. */
export function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return value;
}

/**
 * Converts a non-negative bigint to `length` big-endian bytes.
 * Throws a RangeError if the value is negative or does not fit in `length` bytes.
 */
export function bigIntToBytes(value: bigint, length = 32): Uint8Array {
  if (value < 0n) {
    throw new RangeError(`cannot convert a negative value to bytes: ${value}`);
  }
  if (value >= 1n << BigInt(8 * length)) {
    throw new RangeError(`${value} does not fit in ${length} bytes`);
  }
  const bytes = new Uint8Array(length);
  let rest = value;
  for (let i = length - 1; i >= 0; i--) {
    bytes[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return bytes;
}
