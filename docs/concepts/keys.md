# Keys

A user has a single secret, the spending key `sk`: a random non-zero field element. Every other key is derived from it.

| Key     | Derivation                                            | Use            |
| ------- | ----------------------------------------------------- | -------------- |
| `pk`    | `Poseidon(DS_SK, sk)`                                 | Owns notes     |
| `encSk` | `HKDF-SHA256(sk, info = "zeth-enc-key-v1")`, 32 bytes | Decrypts notes |
| `encPk` | `X25519(encSk)`                                       | Encrypts notes |

`sk != 0`: 0 is the typical value of an uninitialized key, and anyone could compute its public key.

`pk` uses Poseidon because the circuits recompute it. `encSk` is only used outside the circuits, by X25519: it uses HKDF-SHA256, the standard key derivation function, which gives 32 uniform bytes.

## Address

To receive notes, a user gives their address `(pk, encPk)`, encoded as:

```
"zeth_" || hex(pk (32) || encPk (32) || SHA-256(pk || encPk)[0..4])
```

The 4-byte checksum catches typos and truncated copies.

> Whoever learns `sk` can spend every note of the user and decrypt every note sent to them.
