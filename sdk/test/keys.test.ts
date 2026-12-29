import { expect } from "chai";
import { x25519 } from "@noble/curves/ed25519.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

import {
  ADDRESS_PREFIX,
  DS_SK,
  FIELD_SIZE,
  SECRET_KEY_PREFIX,
  bigIntToBytes,
  decodeAddress,
  decodeSecretKey,
  deriveAddress,
  deriveEncryptionKeys,
  derivePublicKey,
  deriveSecretKeyFromSignature,
  encodeAddress,
  encodeSecretKey,
  generateSecretKey,
  isFieldElement,
  poseidon2,
  secretKeyTypedData,
} from "../src/index.ts";

// Order of the secp256k1 group
const SECP256K1_N =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

// Encodes `sk` with a valid checksum, without checking it: used to build keys
// that only the key check should reject
function encodeSecretKeyUnchecked(sk: bigint): string {
  const payload = bigIntToBytes(sk);
  const checksum = sha256(payload).slice(0, 4);
  return SECRET_KEY_PREFIX + bytesToHex(concatBytes(payload, checksum));
}

// Ethereum-style signature (r || s || v, v = 27 or 28) of `hash` by `privateKey`.
// noble signs deterministically (RFC 6979), as wallets do
function sign(hash: Uint8Array, privateKey: Uint8Array): Uint8Array {
  const recovered = secp256k1.sign(hash, privateKey, {
    prehash: false,
    format: "recovered",
  });
  return concatBytes(recovered.slice(1), new Uint8Array([27 + recovered[0]]));
}

// Signature with s replaced by n - s: the other valid form of the same
// ECDSA signature
function withHighS(signature: Uint8Array): Uint8Array {
  const s = BigInt("0x" + bytesToHex(signature.slice(32, 64)));
  return concatBytes(
    signature.slice(0, 32),
    bigIntToBytes(SECP256K1_N - s),
    signature.slice(64),
  );
}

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
      // What encryption relies on: both sides compute the same secret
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

  describe("secret key encoding", function () {
    it("Should round-trip any secret key", function () {
      for (const sk of [1n, FIELD_SIZE - 1n, generateSecretKey()]) {
        const text = encodeSecretKey(sk);
        expect(text.startsWith(SECRET_KEY_PREFIX)).to.equal(true);
        expect(text).to.have.length(SECRET_KEY_PREFIX.length + 72);
        expect(decodeSecretKey(text)).to.equal(sk);
      }
    });

    it("Should not encode an invalid secret key", function () {
      for (const sk of [0n, FIELD_SIZE, -1n]) {
        expect(() => encodeSecretKey(sk), `${sk}`).to.throw(RangeError);
      }
    });

    it("Should reject a malformed text", function () {
      const text = encodeSecretKey(generateSecretKey());
      const hex = text.slice(SECRET_KEY_PREFIX.length);
      // Changes one character of the key, keeping the checksum
      const typo =
        SECRET_KEY_PREFIX + (hex[0] === "0" ? "1" : "0") + hex.slice(1);
      for (const [bad, message] of [
        ["zeth_" + hex, "must start with"],
        [text.slice(0, -2), "72 lowercase hexadecimal"],
        [text + "00", "72 lowercase hexadecimal"],
        [SECRET_KEY_PREFIX + hex.toUpperCase(), "72 lowercase hexadecimal"],
        [typo, "checksum"],
      ]) {
        expect(() => decodeSecretKey(bad), bad).to.throw(message);
      }
    });

    it("Should reject an invalid key with a valid checksum", function () {
      for (const sk of [0n, FIELD_SIZE]) {
        expect(() => decodeSecretKey(encodeSecretKeyUnchecked(sk))).to.throw(
          RangeError,
        );
      }
    });
  });

  describe("secretKeyTypedData", function () {
    it("Should not change: a change would give every user a new key", function () {
      expect(secretKeyTypedData(11155111)).to.deep.equal({
        domain: { name: "Zeth", version: "1", chainId: 11155111 },
        types: { ZethKey: [{ name: "warning", type: "string" }] },
        primaryType: "ZethKey",
        message: {
          warning:
            "Sign this message to derive your Zeth key. Whoever gets this " +
            "signature can spend your private notes: only sign it in the Zeth app.",
        },
      });
    });

    it("Should depend on the chain", function () {
      expect(secretKeyTypedData(1).domain.chainId).to.equal(1);
      expect(secretKeyTypedData(31337).domain.chainId).to.equal(31337);
    });

    it("Should reject an invalid chain ID", function () {
      for (const chainId of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        expect(() => secretKeyTypedData(chainId), `${chainId}`).to.throw(
          RangeError,
        );
      }
    });
  });

  describe("deriveSecretKeyFromSignature", function () {
    const hash = sha256(new TextEncoder().encode("zeth"));
    const signature = sign(hash, new Uint8Array(32).fill(1));

    it("Should match the value computed with Python's HKDF", function () {
      expect(bytesToHex(signature)).to.equal(
        "f8bc76515acdf8497a1edcaf90d2fc8c79cd61e5ffa9abff85acdf401e04f624" +
          "3b12d9f245b3e0361fbf69b63291690a0daa65b616e127f3ad3786059b0a5732" +
          "1c",
      );
      expect(deriveSecretKeyFromSignature(signature)).to.equal(
        15575405252613903864920523060052534989231995752119914256018910955711082317471n,
      );
    });

    it("Should return a non-zero field element", function () {
      const sk = deriveSecretKeyFromSignature(signature);
      expect(sk).to.not.equal(0n);
      expect(isFieldElement(sk)).to.equal(true);
    });

    it("Should give the same key for the same wallet and message", function () {
      const privateKey = secp256k1.utils.randomSecretKey();
      expect(deriveSecretKeyFromSignature(sign(hash, privateKey))).to.equal(
        deriveSecretKeyFromSignature(sign(hash, privateKey)),
      );
    });

    it("Should give different keys for different wallets or messages", function () {
      const other = sha256(new TextEncoder().encode("other"));
      const keys = [
        sign(hash, new Uint8Array(32).fill(1)),
        sign(hash, new Uint8Array(32).fill(2)),
        sign(other, new Uint8Array(32).fill(1)),
      ].map((s) => deriveSecretKeyFromSignature(s));
      expect(new Set(keys).size).to.equal(3);
    });

    it("Should accept bytes and 0x-prefixed hexadecimal, in any case", function () {
      const sk = deriveSecretKeyFromSignature(signature);
      const hex = "0x" + bytesToHex(signature);
      expect(deriveSecretKeyFromSignature(hex)).to.equal(sk);
      expect(
        deriveSecretKeyFromSignature(hex.toUpperCase().replace("0X", "0x")),
      ).to.equal(sk);
    });

    it("Should ignore v and the form of s", function () {
      const sk = deriveSecretKeyFromSignature(signature);
      for (const v of [0, 1, 27, 28]) {
        const other = Uint8Array.from(signature);
        other[64] = v;
        expect(deriveSecretKeyFromSignature(other), `v = ${v}`).to.equal(sk);
      }
      expect(deriveSecretKeyFromSignature(withHighS(signature))).to.equal(sk);
    });

    it("Should reject a signature of the wrong length or encoding", function () {
      const hex = bytesToHex(signature);
      for (const bad of [
        signature.slice(0, 64),
        concatBytes(signature, new Uint8Array(1)),
        hex,
        "0x" + hex.slice(2),
        "0x" + hex + "00",
        "0x" + hex.slice(0, -1) + "g",
      ]) {
        expect(() => deriveSecretKeyFromSignature(bad)).to.throw(
          "signature must be",
        );
      }
    });

    it("Should reject r or s out of [1, n - 1]", function () {
      for (const [r, s] of [
        [0n, 1n],
        [1n, 0n],
        [SECP256K1_N, 1n],
        [1n, SECP256K1_N],
      ]) {
        const bad = concatBytes(
          bigIntToBytes(r),
          bigIntToBytes(s),
          hexToBytes("1b"),
        );
        expect(() => deriveSecretKeyFromSignature(bad), `${r}, ${s}`).to.throw(
          "invalid ECDSA signature",
        );
      }
    });
  });
});
