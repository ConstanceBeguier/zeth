# Shield

Deposits `amount` tokens and creates a note of that amount.

```solidity
function shield(
    uint256 commitment,
    uint256 amount,
    bytes encryptedNote,
    Groth16Proof proof
)
```

## Inputs

| Input           | Description                                      |
| --------------- | ------------------------------------------------ |
| `commitment`    | Commitment of the new note                       |
| `amount`        | Amount deposited, which is the note's amount     |
| `encryptedNote` | The new note, encrypted for its owner (88 bytes) |
| `proof`         | Groth16 proof                                    |

Public inputs of the proof:
`[commitment, amount, encryptedNoteHash, depositor]`, with
`encryptedNoteHash = keccak256(encryptedNote) mod p` and
`depositor = msg.sender`.

## Checked by the contract

- `0 < amount < 2^64`
- `0 < commitment < p`, and `commitment` is not already in the tree
- The tree is not full (`2^20` leaves)
- `encryptedNote` is 88 bytes
- The proof is valid for the public inputs
- The pool receives exactly `amount` tokens from `msg.sender`

## Proven by the ZKP

Public inputs: `commitment`, `amount`, `encryptedNoteHash`, `depositor`.

Private inputs: `pk`, `nonce`.

Constraints:

```
pk != 0
amount < 2^64
commitment = Poseidon(DS_CMT, pk, amount, nonce)
```

`encryptedNoteHash` and `depositor` appear in no equation: they are only bound
to the proof.

Binding `depositor` makes the proof valid only for its sender. Without it,
anyone could copy a pending shield and send it first: they would pay for the
note themselves, so the only harm is that the original shield reverts
(`DuplicateCommitment`) and `Shielded` names them as the depositor. It is bound
anyway because it costs almost nothing, and it mirrors `receiver` in
[unshield](unshield.md), where binding is essential: without it, anyone could
redirect a pending unshield to their own address.

## State changes

- `commitment` is inserted in the tree, and the new root is added to
  `knownRoots`
- `amount` tokens move from `msg.sender` to the pool

## Events

- `NoteCreated(commitment, leafIndex, encryptedNote)`
- `Shielded(msg.sender, amount)`
