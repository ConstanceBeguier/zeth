# Unshield

Spends a note and sends its whole amount to `receiver`.

```solidity
function unshield(
    uint256 root,
    uint256 nullifier,
    address receiver,
    uint256 amount,
    Groth16Proof proof
)
```

## Inputs

| Input       | Description                                      |
| ----------- | ------------------------------------------------ |
| `root`      | A root the tree has had, which contains the note |
| `nullifier` | Nullifier of the spent note                      |
| `receiver`  | Address receiving the tokens                     |
| `amount`    | Amount of the note, withdrawn entirely           |
| `proof`     | Groth16 proof                                    |

Public inputs of the proof: `[root, nullifier, amount, receiver]`.

## Checked by the contract

- `receiver != 0`
- `root` is in `knownRoots`
- `nullifier < p`, and not already revealed
- `amount < 2^64`
- The proof is valid for the public inputs

## Proven by the ZKP

Public inputs: `root`, `nullifier`, `amount`, `receiver`.

Private inputs: `sk`, `nonce`, and the Merkle path of the note (`depth`,
`index`, `siblings`).

Constraints:

```
sk != 0
amount < 2^64
pk = Poseidon(DS_SK, sk)
cm = Poseidon(DS_CMT, pk, amount, nonce)
nullifier = Poseidon(DS_NF, cm, sk)
0 <= depth <= 20
root = MerkleRoot(cm, depth, index, siblings)
```

`pk` is computed from `sk` inside the circuit, so the note is owned by `sk`.
`MerkleRoot` is zk-kit's `BinaryMerkleRoot`. `receiver` appears in no equation:
it is only bound to the proof.

Binding `receiver` makes the proof valid only for this receiver. Without it,
anyone could copy a pending unshield, replace `receiver` with their own address
and send it first: they would get the tokens, and the original unshield would
revert (`AlreadySpent`). Anyone can send the transaction, for example a relayer:
the tokens still go to `receiver`.

## State changes

- `nullifier` is added to `nullifiers`
- `amount` tokens move from the pool to `receiver`

## Events

- `NullifierRevealed(nullifier)`
- `Unshielded(receiver, amount)`
