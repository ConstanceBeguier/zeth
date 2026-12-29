# @zeth/sdk

TypeScript code shared by the Zeth frontend and the backend tests: Poseidon
hashes, keys, notes, encryption, the Merkle tree and the proofs. It provides:

- `constants`: the protocol constants, equal to those of the `ShieldedPool`
  contract (`FIELD_SIZE`, `MAX_AMOUNT`, the domain separation tags,
  `ENCRYPTED_NOTE_SIZE`, `MAX_TREE_DEPTH`, `MAX_LEAVES`).
- `field`: field element checks (`isFieldElement`, `assertFieldElement`), a
  uniformly random field element drawn with the platform's secure random
  generator (`randomFieldElement`), and big-endian conversions between bytes and
  `bigint` (`bytesToBigInt`, `bigIntToBytes`).
- `poseidon`: `poseidon2`, `poseidon3` and `poseidon4`, the Poseidon hash with
  the circomlib parameters (same results as the circuits and the contract),
  built on [`poseidon-lite`](https://www.npmjs.com/package/poseidon-lite).
  Inputs must be field elements, otherwise they throw a `RangeError`.
- `keys`: a user's keys, all derived from a single secret key `sk` (a non-zero
  field element), obtained in one of two ways:
  - a random key from `generateSecretKey`, which the user saves as text with
    `encodeSecretKey` / `decodeSecretKey`: `zethsk_` followed by the hexadecimal
    of `sk || checksum`;
  - `deriveSecretKeyFromSignature(signature)`: the key derived from the wallet's
    signature of the EIP-712 message `secretKeyTypedData(chainId)`, so that the
    wallet is enough to recover it. The signature is as secret as the key, and
    the wallet must sign deterministically: check that two signatures are equal
    first.

  From `sk`:

  - `derivePublicKey(sk)`: `pk = Poseidon(DS_SK, sk)`, which owns notes;
  - `deriveEncryptionKeys(sk)`: the X25519 key pair `(encSk, encPk)` used to
    encrypt notes, derived from `sk` with HKDF-SHA256;
  - `deriveAddress(sk)`: the address `(pk, encPk)` a user gives to receive
    notes, and `encodeAddress` / `decodeAddress` to write it as text: `zeth_`
    followed by the hexadecimal of `pk || encPk || checksum`, where the 4-byte
    checksum (SHA-256) catches typos.

  Since `encSk` is derived from `sk`, anyone who learns `sk` can also decrypt
  every note sent to that user.

- `note`: the `Note` type `(pk, amount, nonce)`, `createNote(pk, amount)` with a
  random nonce, `computeCommitment(note)`
  (`Poseidon(DS_CMT, pk, amount, nonce)`), `computeNullifier(commitment, sk)`
  (`Poseidon(DS_NF, commitment, sk)`) and `computeNoteNullifier(note, sk)`,
  which also checks that `sk` owns the note. Every function checks its inputs
  like the contract: a value the contract would reject throws here too.
- `encryption`: `encryptNote(note, recipientEncPk)` encrypts a note's amount and
  nonce for its recipient into 88 bytes (X25519 with a fresh ephemeral key per
  note, HKDF-SHA256, ChaCha20-Poly1305 with the commitment as associated data).
  `decryptNote(encryptedNote, commitment, recipient)` returns the note, or
  `null` if it is not for this recipient, has been tampered with, or does not
  match `commitment`. `recipient` holds `pk`, `encSk` and `encPk`: build it once
  with `deriveRecipientKeys(sk)` and reuse it while scanning, so that `encPk` is
  not recomputed for every note. `hashEncryptedNote` and `hashEncryptedNotes`
  compute the public input bound to the proof, exactly as the contract does
  (`keccak256(...) mod p`).
- `merkle`: `MerkleTree`, the same Lean Incremental Merkle Tree as the contract
  ([`@zk-kit/lean-imt`](https://www.npmjs.com/package/@zk-kit/lean-imt),
  Poseidon nodes). Its root is 0 while it is empty, it rejects the commitments
  the contract rejects (0, not a field element, duplicates, more than
  `MAX_LEAVES`), and `MerkleTree.fromNoteCreatedEvents(events)` rebuilds it from
  `NoteCreated` events, checking that none is missing.
  `generateProof(leafIndex)` returns a Merkle proof in the format of the zk-kit
  circom template: it only contains the siblings that exist, and its `index` is
  the path bits, not the leaf's position (`leafIndex`).
  `MerkleTree.verifyProof(proof)` checks a proof against its root.
- `proof`: Groth16 proofs of the circuits, with
  [snarkjs](https://github.com/iden3/snarkjs).
  `proveShield(note, encryptedNote, depositor, artifacts)` returns a shield
  proof and its public inputs, computed as the contract does (commitment,
  amount, encrypted note hash, depositor address); it rejects what the contract
  would reject (amount of 0, among others). `artifacts` holds the circuit's
  `.wasm` and `.zkey` files from `circuits/artifacts/`: paths in Node.js, URLs
  in browsers, or their content.
  `verifyShieldProof(verificationKey, shieldProof)` checks a proof with the
  circuit's `.vkey.json`.
  `proveUnshield(note, sk, merkleProof, receiver, artifacts)` proves that `sk`
  owns `note` and that `merkleProof` (from `MerkleTree.generateProof`) shows it
  is in the tree; the contract accepts the proof only if `merkleProof.root` is
  one of its known roots. It rejects what the contract would reject (key that
  does not own the note, Merkle proof that is invalid or for another note, zero
  or invalid receiver address).
  `verifyUnshieldProof(verificationKey, unshieldProof)` checks it.
  `provePrivateTransfer(sk, inputs, merkleProofs, outputs, encryptedNotes, ...)`
  (its last argument is `artifacts`) proves that `sk` owns the two `inputs`,
  that `merkleProofs` (for the same root) show they are in the tree, and that
  the two `outputs` have the same total amount; it binds the outputs'
  `encryptedNotes`. It rejects what the contract would reject (key that does not
  own an input, the same note spent twice, invalid Merkle proofs or for
  different roots, two equal outputs or an output equal to an input, unbalanced
  amounts, among others); it does not check that the inputs are unspent, nor
  that an output is not already elsewhere in the tree.
  `verifyPrivateTransferProof(verificationKey, privateTransferProof)` checks it.
  `toSolidityProof(proof)` converts a proof to the format of the Solidity
  verifiers (`Groth16Proof` in the contract), which orders the coordinates of
  `b` differently. snarkjs starts worker threads: in Node.js, call
  `terminateProver()` once every proof and verification is done (not while one
  is running), or the process does not exit; a later proof starts them again.

## Usage

Install the dependencies from the repository root (npm workspaces), then, in
`sdk/`. The tests run the TypeScript sources directly, which requires Node.js
22.18 or later:

```shell
npm run build      # compile to dist/
npm test           # run the tests (Mocha + Chai)
npm run typecheck
npm run format:check
```
