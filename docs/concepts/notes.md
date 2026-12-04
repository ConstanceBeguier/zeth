# Notes

A note is `(pk, amount, nonce)`:

- `pk`: public key of the owner, `!= 0`
- `amount`: number of tokens, `<= MAX_AMOUNT`
- `nonce`: random field element, drawn for each note

## Commitment

```
cm = Poseidon(DS_CMT, pk, amount, nonce)
```

The contract only stores `cm`, as a leaf of the Merkle tree. The random nonce hides `pk` and `amount`, and makes two notes with the same owner and amount have different commitments.

## Nullifier

```
nf = Poseidon(DS_NF, cm, sk)
```

Spending a note reveals its nullifier, and the contract rejects a nullifier revealed twice. Only the owner, who knows `sk`, can compute it. Nobody else can link `nf` to `cm`, so a spend does not reveal which note it spends.
