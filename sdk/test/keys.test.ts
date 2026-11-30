import { expect } from "chai";
import { x25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";

import {
  ADDRESS_PREFIX,
  DS_SK,
  FIELD_SIZE,
  bigIntToBytes,
  decodeAddress,
  deriveAddress,
  deriveEncryptionKeys,
  derivePublicKey,
  encodeAddress,
  generateSecretKey,
  isFieldElement,
  poseidon2,
} from "../src/index.ts";

// Encodes `pk || encPk` with a valid checksum, without checking pk: used to
// build addresses that only the public key check should reject
function encodeUnchecked(pk: bigint, encPk: Uint8Array): string {
  const payload = concatBytes(bigIntToBytes(pk), encPk);
  const checksum = sha256(payload).slice(0, 4);
  return ADDRESS_PREFIX + bytesToHex(concatBytes(payload, checksum));
}

describe("keys", function () {
  describe("generateSecretKey", function () {
    it("Should return non-zero field elements", function () {
      for (let i = 0; i < 100; i++) {
        const sk = generateSecretKey();
        expect(sk).to.not.equal(0n);
        expect(isFieldElement(sk)).to.equal(true);
      }
    });

    it("Should return a different key each time", function () {
      expect(generateSecretKey()).to.not.equal(generateSecretKey());
    });
  });

  describe("derivePublicKey", function () {
    it("Should be Poseidon(DS_SK, sk)", function () {
      const sk = generateSecretKey();
      expect(derivePublicKey(sk)).to.equal(poseidon2(DS_SK, sk));
    });

    it("Should match the value computed with circomlibjs", function () {
      // Same value as the contract's derivePublicKey(7)
      expect(derivePublicKey(7n)).to.equal(
        2324422178138999802353597641701330110253732970029014650284828039388354214723n,
      );
    });

    it("Should be deterministic and differ between keys", function () {
      const sk = generateSecretKey();
      expect(derivePublicKey(sk)).to.equal(derivePublicKey(sk));
      expect(derivePublicKey(1n)).to.not.equal(derivePublicKey(2n));
    });

    it("Should reject a secret key of 0", function () {
      expect(() => derivePublicKey(0n)).to.throw(RangeError);
    });

    it("Should reject a secret key not smaller than the field size", function () {
      expect(() => derivePublicKey(FIELD_SIZE)).to.throw(RangeError);
      expect(() => derivePublicKey(FIELD_SIZE + 1n)).to.throw(RangeError);
    });

    it("Should reject a negative secret key", function () {
      expect(() => derivePublicKey(-1n)).to.throw(RangeError);
    });
  });

  describe("deriveEncryptionKeys", function () {
    it("Should return a 32-byte X25519 key pair", function () {
      const { encSk, encPk } = deriveEncryptionKeys(generateSecretKey());
      expect(encSk.length).to.equal(32);
      expect(encPk).to.deep.equal(x25519.getPublicKey(encSk));
    });

    it("Should be deterministic and differ between keys", function () {
      const sk = generateSecretKey();
      expect(deriveEncryptionKeys(sk)).to.deep.equal(deriveEncryptionKeys(sk));
      expect(deriveEncryptionKeys(1n).encPk).to.not.deep.equal(
        deriveEncryptionKeys(2n).encPk,
      );
    });

    it("Should give keys that agree on a shared secret", function () {
      // What encryption will rely on: both sides compute the same secret
      const alice = deriveEncryptionKeys(generateSecretKey());
      const bob = deriveEncryptionKeys(generateSecretKey());
      expect(x25519.getSharedSecret(alice.encSk, bob.encPk)).to.deep.equal(
        x25519.getSharedSecret(bob.encSk, alice.encPk),
      );
    });

    it("Should reject an invalid secret key", function () {
      expect(() => deriveEncryptionKeys(0n)).to.throw(RangeError);
      expect(() => deriveEncryptionKeys(FIELD_SIZE)).to.throw(RangeError);
    });
  });

  describe("addresses", function () {
    it("Should derive the address from the secret key", function () {
      const sk = generateSecretKey();
      const address = deriveAddress(sk);
      expect(address.pk).to.equal(derivePublicKey(sk));
      expect(address.encPk).to.deep.equal(deriveEncryptionKeys(sk).encPk);
    });

    it("Should round-trip through its text encoding", function () {
      const address = deriveAddress(generateSecretKey());
      const text = encodeAddress(address);

      expect(text.startsWith(ADDRESS_PREFIX)).to.equal(true);
      expect(text.length).to.equal(ADDRESS_PREFIX.length + 136);
      expect(decodeAddress(text)).to.deep.equal(address);
    });

    it("Should reject a wrong prefix", function () {
      const text = encodeAddress(deriveAddress(generateSecretKey()));
      expect(() =>
        decodeAddress("eth_" + text.slice(ADDRESS_PREFIX.length)),
      ).to.throw("must start with");
    });

    it("Should reject a wrong length", function () {
      const text = encodeAddress(deriveAddress(generateSecretKey()));
      expect(() => decodeAddress(text.slice(0, -2))).to.throw("136");
      expect(() => decodeAddress(text + "00")).to.throw("136");
    });

    it("Should reject characters that are not lowercase hexadecimal", function () {
      const text = encodeAddress(deriveAddress(generateSecretKey()));
      expect(() =>
        decodeAddress(text.toUpperCase().replace("ZETH_", "zeth_")),
      ).to.throw("hexadecimal");
    });

    it("Should reject a typo thanks to the checksum", function () {
      const text = encodeAddress(deriveAddress(generateSecretKey()));
      const i = ADDRESS_PREFIX.length + 10;
      const typo =
        text.slice(0, i) + (text[i] === "0" ? "1" : "0") + text.slice(i + 1);
      expect(() => decodeAddress(typo)).to.throw("checksum");
    });

    it("Should reject an invalid public key, even with a valid checksum", function () {
      const encPk = deriveEncryptionKeys(generateSecretKey()).encPk;
      expect(() => decodeAddress(encodeUnchecked(0n, encPk))).to.throw(
        RangeError,
      );
      expect(() => decodeAddress(encodeUnchecked(FIELD_SIZE, encPk))).to.throw(
        RangeError,
      );
    });

    it("Should refuse to encode an invalid address", function () {
      const encPk = deriveEncryptionKeys(generateSecretKey()).encPk;
      expect(() => encodeAddress({ pk: 0n, encPk })).to.throw(RangeError);
      expect(() => encodeAddress({ pk: 1n, encPk: encPk.slice(1) })).to.throw(
        RangeError,
      );
    });
  });
});
