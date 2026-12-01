import { expect } from "chai";

import {
  FIELD_SIZE,
  assertFieldElement,
  bigIntToBytes,
  bytesToBigInt,
  isFieldElement,
  randomFieldElement,
} from "../src/index.ts";

describe("field", function () {
  describe("isFieldElement / assertFieldElement", function () {
    it("Should accept 0 and p - 1", function () {
      for (const value of [0n, 1n, FIELD_SIZE - 1n]) {
        expect(isFieldElement(value)).to.equal(true);
        expect(() => assertFieldElement(value)).to.not.throw();
      }
    });

    it("Should reject p, values above p and negative values", function () {
      for (const value of [FIELD_SIZE, FIELD_SIZE + 1n, 2n ** 256n, -1n]) {
        expect(isFieldElement(value)).to.equal(false);
        expect(() => assertFieldElement(value)).to.throw(RangeError);
      }
    });

    it("Should name the value in the error message", function () {
      expect(() => assertFieldElement(FIELD_SIZE, "nonce")).to.throw(
        RangeError,
        "nonce is not a field element",
      );
    });
  });

  describe("randomFieldElement", function () {
    it("Should always return a field element", function () {
      for (let i = 0; i < 1000; i++) {
        expect(isFieldElement(randomFieldElement())).to.equal(true);
      }
    });

    it("Should return different values", function () {
      const values = new Set<bigint>();
      for (let i = 0; i < 100; i++) {
        values.add(randomFieldElement());
      }
      expect(values.size).to.equal(100);
    });

    it("Should use the high bits", function () {
      // With 254-bit draws, about half of the values are above 2^253. If only
      // a few bits were random, this would never happen
      let high = 0;
      for (let i = 0; i < 100; i++) {
        if (randomFieldElement() >= 2n ** 253n) high++;
      }
      expect(high).to.be.greaterThan(10);
    });
  });

  describe("bytesToBigInt / bigIntToBytes", function () {
    it("Should use big-endian order", function () {
      expect(bytesToBigInt(new Uint8Array([0x01, 0x02]))).to.equal(258n);
      expect(bigIntToBytes(258n, 2)).to.deep.equal(
        new Uint8Array([0x01, 0x02]),
      );
    });

    it("Should pad to 32 bytes by default", function () {
      const bytes = bigIntToBytes(1n);
      expect(bytes.length).to.equal(32);
      expect(bytes[31]).to.equal(1);
      expect(bytes.slice(0, 31).every((byte) => byte === 0)).to.equal(true);
    });

    it("Should round-trip field elements", function () {
      for (const value of [0n, 1n, FIELD_SIZE - 1n, randomFieldElement()]) {
        expect(bytesToBigInt(bigIntToBytes(value))).to.equal(value);
      }
    });

    it("Should convert empty bytes to 0", function () {
      expect(bytesToBigInt(new Uint8Array())).to.equal(0n);
    });

    it("Should reject a value that does not fit", function () {
      expect(() => bigIntToBytes(2n ** 256n)).to.throw(RangeError);
      expect(() => bigIntToBytes(256n, 1)).to.throw(RangeError);
      expect(bigIntToBytes(255n, 1)).to.deep.equal(new Uint8Array([255]));
    });

    it("Should reject a negative value", function () {
      expect(() => bigIntToBytes(-1n)).to.throw(RangeError);
    });
  });
});
