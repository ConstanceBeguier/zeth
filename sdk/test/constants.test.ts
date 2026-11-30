import { expect } from "chai";

import {
  DS_CMT,
  DS_NF,
  DS_SK,
  ENCRYPTED_NOTE_SIZE,
  FIELD_SIZE,
  MAX_AMOUNT,
  MAX_LEAVES,
  MAX_TREE_DEPTH,
} from "../src/index.ts";

describe("constants", function () {
  it("Should use the order of the BN254 scalar field", function () {
    expect(FIELD_SIZE).to.equal(
      21888242871839275222246405745257275088548364400416034343698204186575808495617n,
    );
  });

  it("Should bound amounts by 2^64 - 1", function () {
    expect(MAX_AMOUNT).to.equal(18446744073709551615n);
  });

  it("Should use distinct domain separation tags", function () {
    expect(new Set([DS_SK, DS_CMT, DS_NF]).size).to.equal(3);
  });

  it("Should hold 2^MAX_TREE_DEPTH notes in the tree", function () {
    expect(MAX_TREE_DEPTH).to.equal(20);
    expect(MAX_LEAVES).to.equal(1_048_576);
  });

  it("Should use 88-byte encrypted notes", function () {
    // ephemeral public key 32 + amount 8 + nonce 32 + authentication tag 16
    expect(ENCRYPTED_NOTE_SIZE).to.equal(32 + 8 + 32 + 16);
  });
});
