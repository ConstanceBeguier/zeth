pragma circom 2.2.0;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";

// Proves commitment = Poseidon(DS_CMT, pk, amount, nonce) without revealing pk
// or nonce.
//
// Public inputs not used by the circuit, only bound to the proof:
// @unused-public-inputs encryptedNoteHash depositor
template Shield() {
    var DS_CMT = 2;

    // Public inputs, in the verifier's order
    signal input commitment;
    signal input amount;
    signal input encryptedNoteHash;
    signal input depositor;

    // Private inputs
    signal input pk;
    signal input nonce;

    // pk != 0: nobody could spend the note
    component pkIsZero = IsZero();
    pkIsZero.in <== pk;
    pkIsZero.out === 0;

    // amount < 2^64
    component amountBits = Num2Bits(64);
    amountBits.in <== amount;
    _ <== amountBits.out;

    component hash = Poseidon(4);
    hash.inputs[0] <== DS_CMT;
    hash.inputs[1] <== pk;
    hash.inputs[2] <== amount;
    hash.inputs[3] <== nonce;
    commitment === hash.out;

    // Unused public inputs must appear in a constraint to be bound to the proof
    signal encryptedNoteHashSquare <== encryptedNoteHash * encryptedNoteHash;
    signal depositorSquare <== depositor * depositor;
}

component main {public [commitment, amount, encryptedNoteHash, depositor]} = Shield();
