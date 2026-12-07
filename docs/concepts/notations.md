# Notations

| Symbol                     | Value                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `p`                        | Order of the BN254 scalar field, `21888242871839275222246405745257275088548364400416034343698204186575808495617`                                                       |
| `Poseidon(x_1, ...)`       | Poseidon hash over BN254, circomlib parameters, 2 to 4 inputs                                                                                                          |
| `DS_SK`, `DS_CMT`, `DS_NF` | Domain separators `1`, `2`, `3`: first input of every Poseidon hash                                                                                                    |
| `X25519(k, u)`             | `x(k·P)`, where `k` is a 32-byte scalar and `P` is either point of Curve25519 with `x(P) = u`: `P` and `−P` give the same result (Diffie-Hellman function of RFC 7748) |
| `X25519(k)`                | `X25519(k, x(G))`, where `G` is the base point of Curve25519 (`x(G) = 9`)                                                                                              |
| `MAX_AMOUNT`               | `2^64 - 1`, largest note amount                                                                                                                                        |
| `MAX_TREE_DEPTH`           | `20`: the tree holds at most `2^20` notes                                                                                                                              |
| `ENCRYPTED_NOTE_SIZE`      | `88` bytes                                                                                                                                                             |

- Keys, nonces, commitments, nullifiers and roots are field elements: integers in `[0, p)`. Every component rejects a value `>= p`: Poseidon reduces its inputs modulo `p`, so `x` and `x + p` would have the same hash. For example, the notes `(pk, amount, nonce)` and `(pk, amount, nonce + p)` would have the same commitment.
- The domain separators make the three hashes distinct functions: a public key can never be taken for a commitment or a nullifier.
- Field elements are encoded as 32 big-endian bytes, amounts as 8.
