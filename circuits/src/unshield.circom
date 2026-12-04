pragma circom 2.2.0;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";
include "@zk-kit/binary-merkle-root.circom/src/binary-merkle-root.circom";

// Proves that the note (pk, amount, nonce), owned by sk (pk = Poseidon(DS_SK, sk)),
// is a leaf of the Merkle tree of root `root` and has nullifier `nullifier`,
// without revealing sk, pk, nonce or the note's position.
//
// Public inputs not used by the circuit, only bound to the proof:
// @unused-public-inputs receiver
template Unshield(MAX_DEPTH) {
    var DS_SK = 1;
    var DS_CMT = 2;
    var DS_NF = 3;

    // Public inputs, in the verifier's order
    signal input root;
    signal input nullifier;
    signal input amount;
    signal input receiver;

    // Private inputs
    signal input sk;
    signal input nonce;
    // Merkle proof of the note's commitment (SDK MerkleTree.generateProof):
    // `depth` siblings, padded with zeros to MAX_DEPTH, and their path bits
    signal input depth;
    signal input index;
    signal input siblings[MAX_DEPTH];

    // sk != 0, as the SDK and the contract require
    signal skIsZero <== IsZero()(sk);
    skIsZero === 0;

    // amount < 2^64
    _ <== Num2Bits(64)(amount);

    signal pk <== Poseidon(2)([DS_SK, sk]);
    signal commitment <== Poseidon(4)([DS_CMT, pk, amount, nonce]);
    signal expectedNullifier <== Poseidon(3)([DS_NF, commitment, sk]);
    nullifier === expectedNullifier;

    // 0 <= depth <= MAX_DEPTH, since BinaryMerkleRoot returns 0 for a larger
    // depth: depth and MAX_DEPTH - depth both fit in 5 bits
    assert(MAX_DEPTH < 32);
    _ <== Num2Bits(5)(depth);
    _ <== Num2Bits(5)(MAX_DEPTH - depth);

    signal expectedRoot <== BinaryMerkleRoot(MAX_DEPTH)(commitment, depth, index, siblings);
    root === expectedRoot;

    // Unused public inputs must appear in a constraint to be bound to the proof
    signal receiverSquare <== receiver * receiver;
}

// MAX_DEPTH is the contract's MAX_TREE_DEPTH
component main {public [root, nullifier, amount, receiver]} = Unshield(20);
