// Merkle tree of note commitments: the same Lean Incremental Merkle Tree
// (zk-kit LeanIMT, Poseidon nodes) as the ShieldedPool contract. A client
// rebuilds it from the NoteCreated events to compute Merkle proofs.
//
// In a LeanIMT, a node without a right sibling is moved up unchanged, so the
// depth grows with the number of leaves. Its Merkle proofs only contain the
// siblings that exist: see MerkleProof.
import { LeanIMT } from "@zk-kit/lean-imt";

import { MAX_LEAVES, MAX_TREE_DEPTH } from "./constants.ts";
import { isFieldElement } from "./field.ts";
import { poseidon2 } from "./poseidon.ts";

/** Hash of two nodes: Poseidon(left, right), as in the contract. */
function hashNodes(left: bigint, right: bigint): bigint {
  return poseidon2(left, right);
}

/**
 * Proof that `leaf` is in the tree with root `root`, in the format of the
 * zk-kit LeanIMT and of its circom template (BinaryMerkleRoot).
 */
export interface MerkleProof {
  /** Root of the tree the proof was generated for */
  root: bigint;
  /** The commitment whose membership is proven */
  leaf: bigint;
  /** Position of the leaf in the tree */
  leafIndex: number;
  /**
   * Path bits, from the leaf to the root, for the levels that have a sibling
   * only. It is not the leaf's position (see leafIndex).
   */
  index: number;
  /** Siblings, from the leaf to the root, for the levels that have one */
  siblings: bigint[];
}

/** A NoteCreated event, as needed to rebuild the tree. */
export interface NoteCreatedEvent {
  commitment: bigint;
  leafIndex: bigint | number;
}

/** Throws unless `commitment` can be a leaf: a non-zero field element. */
function assertLeaf(commitment: bigint): void {
  if (commitment === 0n || !isFieldElement(commitment)) {
    throw new RangeError(
      `commitment must be a non-zero field element: ${commitment}`,
    );
  }
}

/** Merkle tree of note commitments, identical to the contract's tree. */
export class MerkleTree {
  #tree = new LeanIMT<bigint>(hashNodes);

  // Leaf index of every commitment. LeanIMT's own has() and indexOf() scan all
  // the leaves, so checking for duplicates while rebuilding a tree of n leaves
  // would cost n^2 / 2 comparisons: negligible next to the Poseidon hashes for
  // 20,000 notes, but about 12 minutes for a full tree of 2^20 notes. A Map
  // answers in constant time.
  #indexes = new Map<bigint, number>();

  /** Creates a tree with `commitments` as its first leaves, in this order. */
  constructor(commitments: bigint[] = []) {
    this.insertMany(commitments);
  }

  /**
   * Rebuilds the tree from NoteCreated events, given in any order. Throws an
   * Error if the leaf indexes are not exactly 0, 1, ..., n - 1 (a missing or
   * repeated event would give a wrong tree).
   */
  static fromNoteCreatedEvents(events: NoteCreatedEvent[]): MerkleTree {
    const sorted = [...events].sort((a, b) =>
      Number(BigInt(a.leafIndex) - BigInt(b.leafIndex)),
    );
    sorted.forEach((event, i) => {
      if (BigInt(event.leafIndex) !== BigInt(i)) {
        throw new Error(
          `missing or repeated NoteCreated event at leaf index ${i}`,
        );
      }
    });
    return new MerkleTree(sorted.map((event) => event.commitment));
  }

  /** Current root: 0 while the tree is empty, as in the contract. */
  get root(): bigint {
    return this.#tree.size === 0 ? 0n : this.#tree.root;
  }

  /** Number of leaves. */
  get size(): number {
    return this.#tree.size;
  }

  /** Current depth: it grows with the number of leaves. */
  get depth(): number {
    return this.#tree.depth;
  }

  /** Returns whether `commitment` is a leaf of the tree. */
  has(commitment: bigint): boolean {
    return this.#indexes.has(commitment);
  }

  /** Returns the leaf index of `commitment`, or -1 if it is not in the tree. */
  indexOf(commitment: bigint): number {
    return this.#indexes.get(commitment) ?? -1;
  }

  /**
   * Inserts `commitment` as the next leaf. Throws like the contract would: the
   * commitment must be a new non-zero field element, and the tree must not be
   * full (MAX_LEAVES).
   */
  insert(commitment: bigint): void {
    this.insertMany([commitment]);
  }

  /**
   * Inserts `commitments` as the next leaves, in this order, as the contract
   * does for the two outputs of a private transfer. Nothing is inserted if one
   * of them is invalid.
   */
  insertMany(commitments: bigint[]): void {
    if (this.size + commitments.length > MAX_LEAVES) {
      throw new Error("the Merkle tree is full");
    }
    const seen = new Set<bigint>();
    for (const commitment of commitments) {
      assertLeaf(commitment);
      if (this.has(commitment) || seen.has(commitment)) {
        throw new Error(`commitment already in the tree: ${commitment}`);
      }
      seen.add(commitment);
    }
    if (commitments.length > 0) {
      const firstIndex = this.size;
      this.#tree.insertMany(commitments);
      commitments.forEach((commitment, i) => {
        this.#indexes.set(commitment, firstIndex + i);
      });
    }
  }

  /** Returns a Merkle proof for the leaf at `leafIndex`. */
  generateProof(leafIndex: number): MerkleProof {
    if (
      !Number.isInteger(leafIndex) ||
      leafIndex < 0 ||
      leafIndex >= this.size
    ) {
      throw new RangeError(`no leaf at index ${leafIndex}`);
    }
    const proof = this.#tree.generateProof(leafIndex);
    return { ...proof, leafIndex };
  }

  /**
   * Returns whether `proof` is valid: recomputing the root from the leaf, the
   * path bits and the siblings gives `proof.root`. It does not check that the
   * root is one the contract knows (`knownRoots`).
   */
  static verifyProof(proof: MerkleProof): boolean {
    if (proof.siblings.length > MAX_TREE_DEPTH) {
      return false;
    }
    try {
      return LeanIMT.verifyProof(proof, hashNodes);
    } catch {
      // A sibling or the leaf is not a field element
      return false;
    }
  }
}
