# Note encryption

Each new note comes with an encrypted note, published in `NoteCreated`, from which its owner learns `amount` and `nonce`. `pk` is not encrypted: the owner knows it.

## Scheme

ECIES with X25519, HKDF-SHA256 and ChaCha20-Poly1305. To encrypt a note of commitment `cm` for `encPk`:

```
esk, epk = new ephemeral X25519 key pair
key      = HKDF-SHA256(X25519(esk, encPk), salt = epk || encPk, info = "zeth-note-v1")
ct, tag  = ChaCha20-Poly1305(key, iv = 12 zero bytes, plaintext = amount (8) || nonce (32), ad = cm)
```

```
encryptedNote = epk (32) || ct (40) || tag (16)    // 88 bytes
```

- A fresh ephemeral key per note gives a fresh symmetric key, so the fixed ChaCha20-Poly1305 IV is safe.
- `cm` is the associated data: an encrypted note copied next to another commitment fails to decrypt.
- Every encrypted note has the same size, so its size reveals nothing.

## Scanning

The owner tries to decrypt every `NoteCreated` with `encSk`. A note is theirs if the tag is valid and `Poseidon(DS_CMT, pk, amount, nonce) = cm`.

## Binding to the transaction

The proof binds the encrypted notes through a public input:

- shield: `keccak256(encryptedNote) mod p`
- private transfer: `keccak256(encryptedNote_0 || encryptedNote_1) mod p`

Nobody can replace the encrypted notes of a pending transaction. Nothing proves that an encrypted note matches its commitment: a dishonest sender can make a note unspendable for its recipient.
