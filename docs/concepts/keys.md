# Keys

A user has a single secret, the spending key `sk`: a non-zero field element.
Every other key is derived from it.

| Key     | Derivation                                  | Use            |
| ------- | ------------------------------------------- | -------------- |
| `pk`    | `Poseidon(DS_SK, sk)`                       | Owns notes     |
| `encSk` | `HKDF-SHA256(sk, info = "zeth-enc-key-v1")` | Decrypts notes |
| `encPk` | `X25519(encSk)`                             | Encrypts notes |

`sk != 0`: 0 is the typical value of an uninitialized key, and anyone could
compute its public key.

`pk` uses Poseidon because the circuits recompute it. `encSk` is only used
outside the circuits, by X25519: it uses HKDF-SHA256, the standard key
derivation function, which gives 32 uniform bytes.

## Getting `sk`

The user chooses one of two ways:

- **Dedicated key**: a random `sk`, that the user saves as text:

  ```
  "zethsk_" || hex(sk (32) || SHA-256(sk)[0..4])
  ```

- **Wallet signature**: the user's Ethereum wallet signs a fixed EIP-712
  message, of domain `{ name: "Zeth", version: "1", chainId }`. Then:

  ```
  s' = min(s, n - s)    // n: order of secp256k1; v is ignored
  sk = HKDF-SHA256(r || s', info = "zeth-sk-v1"), 64 bytes, mod p
  ```

  Nothing to save: the wallet is enough to recover `sk`, on each chain. The
  wallet must sign deterministically (RFC 6979): the app checks that two
  signatures are equal. Normalizing `s` and ignoring `v` make both forms of the
  same ECDSA signature give the same key.

  The signature is as secret as `sk`: a site that gets the user to sign the same
  message can spend their notes.

## Address

To receive notes, a user gives their address `(pk, encPk)`, encoded as:

```
"zeth_" || hex(pk (32) || encPk (32) || SHA-256(pk || encPk)[0..4])
```

The 4-byte checksum catches typos and truncated copies.

> Whoever learns `sk` can spend every note of the user and decrypt every note
> sent to them.
