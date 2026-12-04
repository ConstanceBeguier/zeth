pragma circom 2.2.0;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";
include "@zk-kit/binary-merkle-root.circom/src/binary-merkle-root.circom";

// Proves that sk owns two notes of the Merkle tree of root `root`, whose
// nullifiers are `nullifiers`, and that `commitments` are the commitments of two
// new notes of the same total amount, without revealing sk, the notes or their
// positions.
//
// Public inputs not used by the circuit, only bound to the proof:
// @unused-public-inputs encryptedNotesHash
template PrivateTransfer(MAX_DEPTH) {
    var DS_SK = 1;

    // Public inputs, in the verifier's order
    signal input root;
    signal input nullifiers[2];
    signal input commitments[2];
    signal input encryptedNotesHash;

    // Private inputs: the spent notes (owned by sk), with the Merkle proofs of
    // their commitments (SDK MerkleTree.generateProof: `depth` siblings, padded
    // with zeros to MAX_DEPTH, and their path bits)...
    signal input sk;
    signal input inAmounts[2];
    signal input inNonces[2];
    signal input inDepths[2];
    signal input inIndexes[2];
    signal input inSiblings[2][MAX_DEPTH];
    // ... and the new notes
    signal input outPks[2];
    signal input outAmounts[2];
    signal input outNonces[2];

    // sk != 0, as the SDK and the contract require
    signal skIsZero <== IsZero()(sk);
    skIsZero === 0;

    signal pk <== Poseidon(2)([DS_SK, sk]);

    signal expectedNullifiers[2];
    signal expectedCommitments[2];
    for (var i = 0; i < 2; i++) {
        expectedNullifiers[i] <== SpentNote(MAX_DEPTH)(
            sk, pk, inAmounts[i], inNonces[i], root,
            inDepths[i], inIndexes[i], inSiblings[i]
        );
        nullifiers[i] === expectedNullifiers[i];

        expectedCommitments[i] <== NewNote()(outPks[i], outAmounts[i], outNonces[i]);
        commitments[i] === expectedCommitments[i];
    }

    // No overflow: every amount is smaller than 2^64, so both sums are smaller
    // than 2^65
    inAmounts[0] + inAmounts[1] === outAmounts[0] + outAmounts[1];

    // Unused public inputs must appear in a constraint to be bound to the proof
    signal encryptedNotesHashSquare <== encryptedNotesHash * encryptedNotesHash;
}

// Returns the nullifier of the note (pk, amount, nonce), owned by sk, after
// checking that amount < 2^64 and that the note is a leaf of the tree of root
// `root`
template SpentNote(MAX_DEPTH) {
    var DS_CMT = 2;
    var DS_NF = 3;

    signal input sk;
    signal input pk;
    signal input amount;
    signal input nonce;
    signal input root;
    signal input depth;
    signal input index;
    signal input siblings[MAX_DEPTH];
    signal output nullifier;

    _ <== Num2Bits(64)(amount);
    signal commitment <== Poseidon(4)([DS_CMT, pk, amount, nonce]);
    nullifier <== Poseidon(3)([DS_NF, commitment, sk]);

    // 0 <= depth <= MAX_DEPTH, since BinaryMerkleRoot returns 0 for a larger
    // depth: depth and MAX_DEPTH - depth both fit in 5 bits
    assert(MAX_DEPTH < 32);
    _ <== Num2Bits(5)(depth);
    _ <== Num2Bits(5)(MAX_DEPTH - depth);

    signal expectedRoot <== BinaryMerkleRoot(MAX_DEPTH)(commitment, depth, index, siblings);
    root === expectedRoot;
}

// Returns the commitment of the new note (pk, amount, nonce), after checking
// that pk != 0 (nobody could spend the note) and amount < 2^64
template NewNote() {
    var DS_CMT = 2;

    signal input pk;
    signal input amount;
    signal input nonce;
    signal output commitment;

    signal pkIsZero <== IsZero()(pk);
    pkIsZero === 0;
    _ <== Num2Bits(64)(amount);
    commitment <== Poseidon(4)([DS_CMT, pk, amount, nonce]);
}

// MAX_DEPTH is the contract's MAX_TREE_DEPTH
component main {public [root, nullifiers, commitments, encryptedNotesHash]} = PrivateTransfer(20);
