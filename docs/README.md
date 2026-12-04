# Zeth

Zeth is a shielded pool for a single ERC-20 token. Tokens enter the pool as notes, move between users without revealing who owns or receives them, and leave the pool to a public address.

A note `(pk, amount, nonce)` is stored only as its commitment `cm = Poseidon(DS_CMT, pk, amount, nonce)`, a leaf of a Merkle tree. Spending a note reveals its nullifier `nf = Poseidon(DS_NF, cm, sk)`, where `pk = Poseidon(DS_SK, sk)`. A nullifier can only be revealed once.

Notation: `p` is the order of the BN254 scalar field. Every value hashed with Poseidon, and every public input of a proof, is smaller than `p`.
