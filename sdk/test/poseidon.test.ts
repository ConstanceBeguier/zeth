import { expect } from "chai";

import {
  FIELD_SIZE,
  isFieldElement,
  poseidon2,
  poseidon3,
  poseidon4,
  randomFieldElement,
} from "../src/index.ts";

// Reference values computed with circomlibjs, the JavaScript implementation of
// circomlib's Poseidon. poseidon2(1, 2) is also the value the contract returns
// (PoseidonT3).
const P = FIELD_SIZE;

describe("poseidon", function () {
  it("Should match circomlib for 2 inputs", function () {
    expect(poseidon2(1n, 2n)).to.equal(
      7853200120776062878684798364095072458815029376092732009249414926327459813530n,
    );
    expect(poseidon2(0n, 0n)).to.equal(
      14744269619966411208579211824598458697587494354926760081771325075741142829156n,
    );
    expect(poseidon2(P - 1n, P - 1n)).to.equal(
      20092309280547939997162506796691455192771288143174894022739895715370814071035n,
    );
  });

  it("Should match circomlib for 3 inputs", function () {
    expect(poseidon3(1n, 2n, 3n)).to.equal(
      6542985608222806190361240322586112750744169038454362455181422643027100751666n,
    );
    expect(poseidon3(0n, 0n, 0n)).to.equal(
      5317387130258456662214331362918410991734007599705406860481038345552731150762n,
    );
  });

  it("Should match circomlib for 4 inputs", function () {
    expect(poseidon4(1n, 2n, 3n, 4n)).to.equal(
      18821383157269793795438455681495246036402687001665670618754263018637548127333n,
    );
    expect(poseidon4(0n, 0n, 0n, 0n)).to.equal(
      2351654555892372227640888372176282444150254868378439619268573230312091195718n,
    );
  });

  it("Should depend on the order of the inputs", function () {
    expect(poseidon2(1n, 2n)).to.not.equal(poseidon2(2n, 1n));
  });

  it("Should always return a field element", function () {
    for (let i = 0; i < 20; i++) {
      const hash = poseidon4(
        randomFieldElement(),
        randomFieldElement(),
        randomFieldElement(),
        randomFieldElement(),
      );
      expect(isFieldElement(hash)).to.equal(true);
    }
  });

  it("Should reject inputs that are not field elements", function () {
    // Without this check, p + 1 would give the same hash as 1
    expect(() => poseidon2(P + 1n, 2n)).to.throw(
      RangeError,
      "Poseidon input 0",
    );
    expect(() => poseidon3(1n, 2n, P)).to.throw(RangeError, "Poseidon input 2");
    expect(() => poseidon4(1n, -1n, 3n, 4n)).to.throw(
      RangeError,
      "Poseidon input 1",
    );
  });
});
