import { expect } from "chai";
import type { WasmTester } from "circom_tester";
import {
  DS_CMT,
  DS_NF,
  DS_SK,
  MAX_AMOUNT,
  MAX_TREE_DEPTH,
  MerkleTree,
  type Note,
  computeCommitment,
  computeNoteNullifier,
  createNote,
  derivePublicKey,
  generateSecretKey,
  poseidon2,
  poseidon3,
  poseidon4,
  randomFieldElement,
} from "@zeth/sdk";

import { loadCircuit } from "./helpers.ts";

const RECEIVER = 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266n;

// Circuit inputs to unshield `note`, owned by `sk`, from `tree`
function unshieldInputs(note: Note, sk: bigint, tree: MerkleTree) {
  const proof = tree.generateProof(tree.indexOf(computeCommitment(note)));
  return {
    root: proof.root,
    nullifier: computeNoteNullifier(note, sk),
    amount: note.amount,
    receiver: RECEIVER,
    sk,
    nonce: note.nonce,
    depth: BigInt(proof.siblings.length),
    index: BigInt(proof.index),
    siblings: [
      ...proof.siblings,
      ...Array<bigint>(MAX_TREE_DEPTH - proof.siblings.length).fill(0n),
    ],
  };
}
type UnshieldInputs = ReturnType<typeof unshieldInputs>;

// Circuit inputs to unshield the note (Poseidon(DS_SK, sk), amount, nonce), the
// only leaf of its tree, computed without the SDK's checks: for the values the
// SDK refuses
function rawInputs(sk: bigint, amount: bigint, nonce: bigint): UnshieldInputs {
  const pk = poseidon2(DS_SK, sk);
  const commitment = poseidon4(DS_CMT, pk, amount, nonce);
  return {
    // A tree of one leaf has depth 0 and the leaf as its root
    root: commitment,
    nullifier: poseidon3(DS_NF, commitment, sk),
    amount,
    receiver: RECEIVER,
    sk,
    nonce,
    depth: 0n,
    index: 0n,
    siblings: Array<bigint>(MAX_TREE_DEPTH).fill(0n),
  };
}

// Returns whether no witness satisfying the constraints (hence no proof)
// exists for `input`. Typed so that a misspelled signal fails to compile
// instead of being counted as a rejection.
async function isRejected(
  circuit: WasmTester,
  input: UnshieldInputs,
): Promise<boolean> {
  try {
    const witness = await circuit.calculateWitness(input, true);
    await circuit.checkConstraints(witness);
    return false;
  } catch {
    return true;
  }
}

async function isAccepted(
  circuit: WasmTester,
  input: UnshieldInputs,
): Promise<boolean> {
  return !(await isRejected(circuit, input));
}

// A tree of `size` notes owned by random keys, with `note` at `position`
function treeWith(note: Note, size: number, position: number): MerkleTree {
  const other = () =>
    computeCommitment(createNote(derivePublicKey(generateSecretKey()), 1n));
  const leaves = Array.from({ length: size }, other);
  leaves[position] = computeCommitment(note);
  return new MerkleTree(leaves);
}

describe("unshield circuit", function () {
  let circuit: WasmTester;
  const sk = generateSecretKey();
  const pk = derivePublicKey(sk);

  before(async function () {
    circuit = await loadCircuit("../src/unshield.circom");
  });

  it("Should accept a note at any position of trees of various sizes", async function () {
    // A LeanIMT has no fixed depth: 1 leaf gives depth 0 and the root is the
    // leaf, and a node without a sibling moves up unchanged
    for (const [size, position] of [
      [1, 0],
      [2, 1],
      [3, 2],
      [5, 4],
      [8, 3],
      [13, 12],
    ]) {
      const note = createNote(pk, 100n);
      const input = unshieldInputs(note, sk, treeWith(note, size, position));
      expect(await isAccepted(circuit, input), `${size}/${position}`).to.equal(
        true,
      );
    }
  });

  it("Should accept amounts of 0 and 2^64 - 1", async function () {
    for (const amount of [0n, MAX_AMOUNT]) {
      const note = createNote(pk, amount);
      expect(
        await isAccepted(
          circuit,
          unshieldInputs(note, sk, treeWith(note, 3, 1)),
        ),
      ).to.equal(true);
    }
  });

  describe("rejections", function () {
    const note = createNote(pk, 100n);
    let input: UnshieldInputs;

    beforeEach(function () {
      input = unshieldInputs(note, sk, treeWith(note, 5, 2));
    });

    it("Should reject a root of another tree", async function () {
      expect(
        await isRejected(circuit, { ...input, root: input.root + 1n }),
      ).to.equal(true);
    });

    it("Should reject a nullifier that is not the note's", async function () {
      expect(
        await isRejected(circuit, {
          ...input,
          nullifier: input.nullifier + 1n,
        }),
      ).to.equal(true);
    });

    it("Should reject a public amount that is not the note's amount", async function () {
      expect(await isRejected(circuit, { ...input, amount: 101n })).to.equal(
        true,
      );
    });

    it("Should reject a secret key that does not own the note", async function () {
      // Same note, nullifier computed with the other key: the public key
      // derived from the other key does not match the commitment in the tree
      const otherSk = generateSecretKey();
      expect(await isRejected(circuit, { ...input, sk: otherSk })).to.equal(
        true,
      );
    });

    it("Should reject a secret key of 0", async function () {
      // The note of sk = 0 is in the tree and the nullifier is right: only the
      // sk != 0 constraint rejects it
      expect(await isAccepted(circuit, rawInputs(1n, 100n, 1n))).to.equal(true);
      expect(await isRejected(circuit, rawInputs(0n, 100n, 1n))).to.equal(true);
    });

    it("Should reject a wrong nonce or a wrong sibling", async function () {
      expect(
        await isRejected(circuit, { ...input, nonce: input.nonce + 1n }),
      ).to.equal(true);
      const siblings = [...input.siblings];
      siblings[0] += 1n;
      expect(await isRejected(circuit, { ...input, siblings })).to.equal(true);
    });

    it("Should reject a depth greater than MAX_TREE_DEPTH", async function () {
      // BinaryMerkleRoot returns 0 for such a depth: without the depth check,
      // any note would be in the tree of root 0
      for (const depth of [21n, 31n, 32n, randomFieldElement()]) {
        expect(
          await isRejected(circuit, { ...input, root: 0n, depth }),
          `depth ${depth}`,
        ).to.equal(true);
      }
    });

    it("Should reject an amount of 2^64", async function () {
      expect(await isAccepted(circuit, rawInputs(sk, MAX_AMOUNT, 1n))).to.equal(
        true,
      );
      expect(
        await isRejected(circuit, rawInputs(sk, MAX_AMOUNT + 1n, 1n)),
      ).to.equal(true);
    });
  });
});
