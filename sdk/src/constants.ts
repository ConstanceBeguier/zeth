// Protocol constants. They must be equal to the constants of the ShieldedPool
// contract (backend/contracts/ShieldedPool.sol).

/** Order of the BN254 scalar field: every hashed value must be smaller than it. */
export const FIELD_SIZE =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** Largest amount a note can hold: 2^64 - 1. */
export const MAX_AMOUNT = 2n ** 64n - 1n;

/** Domain separation tag for deriving a public key: pk = Poseidon(DS_SK, sk). */
export const DS_SK = 1n;

/** Domain separation tag for commitments: cm = Poseidon(DS_CMT, pk, amount, nonce). */
export const DS_CMT = 2n;

/** Domain separation tag for nullifiers: nf = Poseidon(DS_NF, cm, sk). */
export const DS_NF = 3n;

/** Size in bytes of an encrypted note. */
export const ENCRYPTED_NOTE_SIZE = 88;

/** Largest depth the Merkle tree may reach. */
export const MAX_TREE_DEPTH = 20;

/** Largest number of notes the Merkle tree may hold: 2^MAX_TREE_DEPTH. */
export const MAX_LEAVES = 2 ** MAX_TREE_DEPTH;
