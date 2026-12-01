// Poseidon hash over the BN254 scalar field, with the circomlib parameters: it
// gives the same results as circomlib (circuits) and poseidon-solidity
// (contract). Each size is imported on its own, since each one embeds its own
// constants and the frontend should only load the ones it uses.
import { poseidon2 as poseidonLite2 } from "poseidon-lite/poseidon2";
import { poseidon3 as poseidonLite3 } from "poseidon-lite/poseidon3";
import { poseidon4 as poseidonLite4 } from "poseidon-lite/poseidon4";

import { assertFieldElement } from "./field.ts";

// poseidon-lite does not check its inputs. They must be field elements, as in
// the contract: otherwise x and x + p could give the same hash.
function checkInputs(inputs: bigint[]): void {
  inputs.forEach((input, i) =>
    assertFieldElement(input, `Poseidon input ${i}`),
  );
}

/** Poseidon hash of 2 field elements (circomlib `Poseidon(2)`). */
export function poseidon2(a: bigint, b: bigint): bigint {
  checkInputs([a, b]);
  return poseidonLite2([a, b]);
}

/** Poseidon hash of 3 field elements (circomlib `Poseidon(3)`). */
export function poseidon3(a: bigint, b: bigint, c: bigint): bigint {
  checkInputs([a, b, c]);
  return poseidonLite3([a, b, c]);
}

/** Poseidon hash of 4 field elements (circomlib `Poseidon(4)`). */
export function poseidon4(a: bigint, b: bigint, c: bigint, d: bigint): bigint {
  checkInputs([a, b, c, d]);
  return poseidonLite4([a, b, c, d]);
}
