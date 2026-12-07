# Note encryption

To spend a note, its owner needs its `amount` and `nonce`: the proof recomputes
its commitment from them. Each new note comes with an encrypted note, published
in `NoteCreated`, from which its owner learns `amount` and `nonce`. `pk` is not
encrypted: the owner knows it.

## Scheme

ECIES (Elliptic Curve Integrated Encryption Scheme) with X25519, HKDF-SHA256 and
ChaCha20-Poly1305.

### Encryption, by the sender

To encrypt a note of commitment `cm` for `encPk`:

```
esk     = 32 random bytes, drawn for each note, then discarded
epk     = X25519(esk)
key     = HKDF-SHA256(X25519(esk, encPk),
                      salt = epk || encPk, info = "zeth-note-v1")
ct, tag = ChaCha20-Poly1305(key, iv = 12 zero bytes, ad = cm,
                            plaintext = amount (8) || nonce (32))
```

### Published

`NoteCreated` publishes `cm` and:

```
encryptedNote = epk (32) || ct (40) || tag (16)    // 88 bytes
```

`epk` is public so that the recipient can compute the shared secret. `esk` and
`key` stay secret.

### Decryption, by the recipient

The recipient tries to decrypt every `NoteCreated` with `encSk`:

```
key             = HKDF-SHA256(X25519(encSk, epk),
                              salt = epk || encPk, info = "zeth-note-v1")
amount || nonce = ChaCha20-Poly1305-Decrypt(key, iv = 12 zero bytes, ad = cm,
                                            ct, tag)
```

`X25519(encSk, epk) = X25519(esk, encPk)`: both are `x(esk·encSk·G)`. The note
is theirs if the tag is valid and `Poseidon(DS_CMT, pk, amount, nonce) = cm`.

### Properties

- A fresh ephemeral key per note gives a fresh symmetric key, so the fixed
  ChaCha20-Poly1305 IV is safe.
- `cm` is the associated data: an encrypted note copied next to another
  commitment fails to decrypt.
- Every encrypted note has the same size, so its size reveals nothing.

## Binding to the transaction

The proof binds the encrypted notes through a public input:

- shield: `keccak256(encryptedNote) mod p`
- private transfer: `keccak256(encryptedNote_0 || encryptedNote_1) mod p`

Nobody can replace the encrypted notes of a pending transaction. Nothing proves
that an encrypted note matches its commitment: a dishonest sender can make a
note unspendable for its recipient.
