# Notations

| Symbol                     | Value                                                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `p`                        | Order of the BN254 scalar field, `21888242871839275222246405745257275088548364400416034343698204186575808495617` |
| `Poseidon(x_1, ...)`       | Poseidon hash over BN254, circomlib parameters, 2 to 4 inputs                                                    |
| `DS_SK`, `DS_CMT`, `DS_NF` | Domain separators `1`, `2`, `3`: first input of every Poseidon hash                                              |
| `MAX_AMOUNT`               | `2^64 - 1`, largest note amount                                                                                  |
| `MAX_TREE_DEPTH`           | `20`: the tree holds at most `2^20` notes                                                                        |
| `ENCRYPTED_NOTE_SIZE`      | `88` bytes                                                                                                       |

- Keys, nonces, commitments, nullifiers and roots are field elements: integers in `[0, p)`. Every component rejects a value `>= p`, since Poseidon would reduce it modulo `p` and two values would give the same hash.
- The domain separators make the three hashes distinct functions: a public key can never be taken for a commitment or a nullifier.
- Field elements are encoded as 32 big-endian bytes, amounts as 8.
