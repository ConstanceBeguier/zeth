# Private transfer

Spends two notes owned by the same key and creates two notes of the same total amount.

```solidity
function privateTransfer(
    uint256 root,
    uint256[2] inputNullifiers,
    uint256[] outputCommitments,
    bytes[2] encryptedNotes,
    Groth16Proof proof
)
```

## Inputs

| Input               | Description                                                   |
| ------------------- | ------------------------------------------------------------- |
| `root`              | A root the tree has had, which contains both spent notes      |
| `inputNullifiers`   | Nullifiers `nf_0`, `nf_1` of the spent notes                  |
| `outputCommitments` | Commitments `cm'_0`, `cm'_1` of the new notes                 |
| `encryptedNotes`    | The two new notes, encrypted for their owners (88 bytes each) |
| `proof`             | Groth16 proof                                                 |

Public inputs of the proof: `[root, nf_0, nf_1, cm'_0, cm'_1, encryptedNotesHash]`, with `encryptedNotesHash = keccak256(encryptedNote_0 || encryptedNote_1) mod p`.

## Checked by the contract

- `root` is in `knownRoots`
- Both nullifiers are `< p`, different, and not already revealed
- Exactly two commitments, `0 < cm'_i < p`, different, and not already in the tree
- The tree has room for two leaves
- Both encrypted notes are 88 bytes
- The proof is valid for the public inputs

## Proven by the ZKP

Public inputs: `root`, `nf_0`, `nf_1`, `cm'_0`, `cm'_1`, `encryptedNotesHash`.

Private inputs:

- `sk`
- spent notes: `amount_i`, `nonce_i` and Merkle paths (`depth_i`, `index_i`, `siblings_i`), for `i` in `{0, 1}`
- new notes: `pk'_i`, `amount'_i`, `nonce'_i`, for `i` in `{0, 1}`

Constraints, for `i` in `{0, 1}`:

```
sk != 0
pk = Poseidon(DS_SK, sk)

// Spent notes
amount_i < 2^64
cm_i = Poseidon(DS_CMT, pk, amount_i, nonce_i)
nf_i = Poseidon(DS_NF, cm_i, sk)
0 <= depth_i <= 20
root = MerkleRoot(cm_i, depth_i, index_i, siblings_i)

// New notes
pk'_i != 0
amount'_i < 2^64
cm'_i = Poseidon(DS_CMT, pk'_i, amount'_i, nonce'_i)

// Balance
amount_0 + amount_1 = amount'_0 + amount'_1
```

Both spent notes use the same `pk`, computed from `sk` inside the circuit, so both are owned by `sk`. `MerkleRoot` is zk-kit's `BinaryMerkleRoot`. The range checks prevent the balance equation from wrapping around `p`. `encryptedNotesHash` appears in no equation: it is only bound to the proof.

## State changes

- Both nullifiers are added to `nullifiers`
- Both commitments are inserted in the tree, and the new root is added to `knownRoots`

## Events

- `NullifierRevealed(nf)` for each spent note
- `NoteCreated(cm, leafIndex, encryptedNote)` for each new note
