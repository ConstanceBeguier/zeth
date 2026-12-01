import { expect } from "chai";

import {
  FIELD_SIZE,
  MerkleTree,
  poseidon2,
  randomFieldElement,
} from "../src/index.ts";

const H = poseidon2;

// `n` distinct random commitments
function commitments(n: number): bigint[] {
  return Array.from({ length: n }, () => randomFieldElement() || 1n);
}

describe("merkle", function () {
  describe("roots", function () {
    it("Should have a root of 0 when empty, as the contract", function () {
      const tree = new MerkleTree();
      expect(tree.root).to.equal(0n);
      expect(tree.size).to.equal(0);
    });

    it("Should follow the LeanIMT rules", function () {
      const [a, b, c, d, e] = commitments(5) as [
        bigint,
        bigint,
        bigint,
        bigint,
        bigint,
      ];
      const tree = new MerkleTree();

      // One leaf: the root is the leaf itself
      tree.insert(a);
      expect(tree.root).to.equal(a);
      // Two leaves: H(a, b)
      tree.insert(b);
      expect(tree.root).to.equal(H(a, b));
      // Three leaves: c has no sibling, so it is moved up without hashing
      tree.insert(c);
      expect(tree.root).to.equal(H(H(a, b), c));
      tree.insert(d);
      expect(tree.root).to.equal(H(H(a, b), H(c, d)));
      tree.insert(e);
      expect(tree.root).to.equal(H(H(H(a, b), H(c, d)), e));
      expect(tree.depth).to.equal(3);
    });

    it("Should give the same root with insert and insertMany", function () {
      const leaves = commitments(7);
      const oneByOne = new MerkleTree();
      for (const leaf of leaves) oneByOne.insert(leaf);

      const twoAtOnce = new MerkleTree(leaves.slice(0, 3));
      twoAtOnce.insertMany(leaves.slice(3, 5));
      twoAtOnce.insertMany(leaves.slice(5));

      expect(twoAtOnce.root).to.equal(oneByOne.root);
      expect(new MerkleTree(leaves).root).to.equal(oneByOne.root);
    });

    it("Should find every leaf by commitment after several insertions", function () {
      const leaves = commitments(50);
      const tree = new MerkleTree(leaves.slice(0, 20));
      for (const leaf of leaves.slice(20, 30)) tree.insert(leaf);
      tree.insertMany(leaves.slice(30));

      leaves.forEach((leaf, i) => {
        expect(tree.has(leaf)).to.equal(true);
        expect(tree.indexOf(leaf)).to.equal(i);
      });
    });

    it("Should find leaves by commitment", function () {
      const leaves = commitments(3);
      const tree = new MerkleTree(leaves);
      expect(tree.has(leaves[1]!)).to.equal(true);
      expect(tree.indexOf(leaves[2]!)).to.equal(2);
      expect(tree.has(123n)).to.equal(false);
      expect(tree.indexOf(123n)).to.equal(-1);
    });
  });

  describe("fromNoteCreatedEvents", function () {
    it("Should rebuild the tree from events given in any order", function () {
      const leaves = commitments(5);
      const events = leaves.map((commitment, i) => ({
        commitment,
        leafIndex: BigInt(i),
      }));

      const tree = MerkleTree.fromNoteCreatedEvents([...events].reverse());

      expect(tree.root).to.equal(new MerkleTree(leaves).root);
    });

    it("Should reject a missing or repeated event", function () {
      const [a, b, c] = commitments(3) as [bigint, bigint, bigint];
      expect(() =>
        MerkleTree.fromNoteCreatedEvents([
          { commitment: a, leafIndex: 0 },
          { commitment: c, leafIndex: 2 },
        ]),
      ).to.throw("leaf index 1");
      expect(() =>
        MerkleTree.fromNoteCreatedEvents([
          { commitment: a, leafIndex: 0 },
          { commitment: b, leafIndex: 0 },
        ]),
      ).to.throw("leaf index 1");
    });
  });

  describe("insert", function () {
    it("Should reject a commitment of 0, as the contract", function () {
      expect(() => new MerkleTree().insert(0n)).to.throw(RangeError);
    });

    it("Should reject a commitment that is not a field element", function () {
      expect(() => new MerkleTree().insert(FIELD_SIZE)).to.throw(RangeError);
    });

    it("Should reject a commitment already in the tree", function () {
      const [a, b] = commitments(2) as [bigint, bigint];
      const tree = new MerkleTree([a]);
      expect(() => tree.insert(a)).to.throw("already in the tree");
      expect(() => tree.insertMany([b, b])).to.throw("already in the tree");
    });

    it("Should insert nothing if one commitment of a batch is invalid", function () {
      const [a, b] = commitments(2) as [bigint, bigint];
      const tree = new MerkleTree([a]);
      expect(() => tree.insertMany([b, 0n])).to.throw(RangeError);
      expect(tree.size).to.equal(1);
      expect(tree.has(b)).to.equal(false);
    });
  });

  describe("proofs", function () {
    it("Should give a valid proof for every leaf, whatever the tree size", function () {
      for (let size = 1; size <= 9; size++) {
        const tree = new MerkleTree(commitments(size));
        for (let leafIndex = 0; leafIndex < size; leafIndex++) {
          const proof = tree.generateProof(leafIndex);
          expect(proof.root).to.equal(tree.root);
          expect(proof.leafIndex).to.equal(leafIndex);
          expect(MerkleTree.verifyProof(proof)).to.equal(true);
        }
      }
    });

    it("Should only include the siblings that exist", function () {
      // In a tree of 5 leaves, the last leaf has a sibling at the top only
      const tree = new MerkleTree(commitments(5));
      expect(tree.generateProof(4).siblings.length).to.equal(1);
      expect(tree.generateProof(0).siblings.length).to.equal(3);
    });

    it("Should stay valid for an old root after new insertions", function () {
      // The contract accepts any known root: an old proof is still valid
      const tree = new MerkleTree(commitments(3));
      const proof = tree.generateProof(1);
      tree.insertMany(commitments(2));
      expect(proof.root).to.not.equal(tree.root);
      expect(MerkleTree.verifyProof(proof)).to.equal(true);
    });

    it("Should reject a proof with a wrong leaf, sibling, root or path", function () {
      const tree = new MerkleTree(commitments(6));
      const proof = tree.generateProof(2);

      expect(
        MerkleTree.verifyProof({ ...proof, leaf: proof.leaf + 1n }),
      ).to.equal(false);
      expect(
        MerkleTree.verifyProof({
          ...proof,
          siblings: [proof.siblings[0]! + 1n, ...proof.siblings.slice(1)],
        }),
      ).to.equal(false);
      expect(
        MerkleTree.verifyProof({ ...proof, root: proof.root + 1n }),
      ).to.equal(false);
      expect(
        MerkleTree.verifyProof({ ...proof, index: proof.index ^ 1 }),
      ).to.equal(false);
    });

    it("Should reject a proof with a value that is not a field element", function () {
      const tree = new MerkleTree(commitments(4));
      const proof = tree.generateProof(1);
      expect(
        MerkleTree.verifyProof({
          ...proof,
          siblings: [
            proof.siblings[0]! + FIELD_SIZE,
            ...proof.siblings.slice(1),
          ],
        }),
      ).to.equal(false);
    });

    it("Should reject a proof longer than the maximum depth", function () {
      const tree = new MerkleTree(commitments(2));
      const proof = tree.generateProof(0);
      expect(
        MerkleTree.verifyProof({ ...proof, siblings: Array(21).fill(1n) }),
      ).to.equal(false);
    });

    it("Should reject a leaf index out of range", function () {
      const tree = new MerkleTree(commitments(3));
      expect(() => tree.generateProof(3)).to.throw(RangeError);
      expect(() => tree.generateProof(-1)).to.throw(RangeError);
      expect(() => tree.generateProof(1.5)).to.throw(RangeError);
    });
  });
});
