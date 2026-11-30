# Zeth backend

Smart contracts of Zeth, built with Hardhat 3. Tests use `mocha` and ethers.js.

## ShieldedPool

`ShieldedPool` holds a single ERC-20 token and keeps track of **notes**. A note is a tuple `(pk, amount, nonce)`:

- `pk = Poseidon(DS_SK, sk)` is the owner's public key, derived from a secret key `sk`.
- `amount` is an amount of tokens, at most `2^64 - 1`.
- `nonce` is a random number that makes each note unique.

The contract only stores the **commitment** of each note, `cm = Poseidon(DS_CMT, pk, amount, nonce)`, as a leaf of a Merkle tree (see below), and rejects a commitment that already exists. Spending a note requires its secret key (`pk` must equal `Poseidon(DS_SK, sk)`) and reveals its **nullifier** `nf = Poseidon(DS_NF, cm, sk)`. The contract stores the nullifiers it has seen and rejects any nullifier revealed twice, which prevents double spending.

| Function                                                                     | What it does                                                                       |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `shield(commitment, amount, encryptedNote, proof)`                           | Deposits `amount` tokens and creates the note with commitment `commitment`.        |
| `privateTransfer(inputNullifiers, outputCommitments, encryptedNotes, proof)` | Spends two notes of the same owner and creates two notes of the same total amount. |
| `unshield(nullifier, receiver, amount, proof)`                               | Spends a note and sends its whole `amount` to `receiver`.                          |

### Public inputs and proofs

All three functions take the **public inputs** of a zero-knowledge proof (commitments, nullifiers, amounts, the receiver of an unshield, the hash of the encrypted notes, the depositor of a shield) and a **proof**. The contract relies on the public inputs alone to prevent double spending: it checks that they are field elements (and that amounts are at most `2^64 - 1`), that the nullifiers have never been revealed, that the commitments are new and that the encrypted notes have the right size, then verifies the proof, then updates its state. For now it also reads the spent notes from the proof, whose existence it checks by looking them up in the Merkle tree until it is checked with a Merkle membership proof. The range checks matter for real proofs: a verifier working modulo `p` could accept `nf + p` as `nf`, which is not in the `nullifiers` mapping, and let a note be spent twice.

For now, the proof is a struct holding the **private inputs in clear**, and the contract verifies it by redoing the computations of the future circuit:

| Proof                  | Private inputs            | What the contract checks                                                                                                                                             |
| ---------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ShieldProof`          | `pk`, `nonce`             | The commitment is `Poseidon(DS_CMT, pk, amount, nonce)`, with the public `amount`.                                                                                   |
| `PrivateTransferProof` | `sk`, `inputs`, `outputs` | `sk` owns both input notes, the notes exist, their nullifiers and the output commitments match the public inputs, and inputs and outputs have the same total amount. |
| `UnshieldProof`        | `sk`, `note`              | `sk` owns the note, the note exists, and its nullifier and amount match the public inputs.                                                                           |

A proof that does not match the public inputs is rejected with `InvalidProof`. Once zero-knowledge proofs are added, these structs will be replaced by real proofs, checked by a verifier contract, and the existence check will become a Merkle membership proof.

> **⚠️ Work in progress:** for now, the proof is in clear, so a transaction reveals its private inputs: spending a note reveals `sk`, `amount` and `nonce`, and a shield reveals the recipient's `pk` and the `nonce`. Anyone who sees a spend can spend all the notes of that key, and, since the planned encryption key is derived from `sk`, decrypt every note ever sent to it. Nothing is bound to the proof yet either: a pending `unshield` can be copied with another `receiver`, and a pending `shield` or `privateTransfer` can be copied or front-run to make it revert with `DuplicateCommitment`. For example, an attacker can read an output note of a pending `privateTransfer` in its proof and `shield` that note first; the victim only has to retry with new nonces. An attacker can also copy a pending `privateTransfer` with random `encryptedNotes` and send it first: the copy succeeds, but its recipients cannot find their notes by decrypting `NoteCreated`. Until proofs are real, they can still read their notes in clear in `proof.outputs`, in the transaction's calldata. Zero-knowledge proofs will remove all these problems.

> **Compute keys and nullifiers locally.** `derivePublicKey(sk)` and `computeNullifier(cm, sk)` are public functions of the contract, but a client must never call them through an RPC node: the call would send `sk` to the node provider, even without a transaction. Clients should compute them locally with a JavaScript Poseidon implementation. The tests call these functions only because they run on a local Hardhat network.

### Merkle tree

Every commitment is inserted as a leaf of a **Lean Incremental Merkle Tree** ([zk-kit `LeanIMT`](https://www.npmjs.com/package/@zk-kit/lean-imt.sol)), whose internal nodes are `Poseidon(left, right)`. Unlike a classic fixed-depth tree, its depth grows with the number of leaves, and a node without a sibling is moved up without being hashed. An insertion is therefore much cheaper: about 220k gas for a `shield` instead of about 730k with a fixed tree of depth 20.

- `currentRoot()` returns the current root (0 while the tree is empty), and `knownRoots(root)` tells whether `root` was the root of the tree after a transaction. Since `privateTransfer` inserts its two outputs at once, the root after its first output only is never recorded: clients must use the roots reached after whole transactions. Future proofs will be able to refer to any known root, so that a proof does not become invalid when another transaction inserts a note first.
- `commitments(cm)` tells whether a note with this commitment was ever created. The tree itself rejects duplicate leaves.
- `privateTransfer` inserts its two output commitments at once, which is why `outputCommitments` is a dynamic array that must hold exactly two elements (`InvalidOutputCount`).
- The tree may hold at most `MAX_LEAVES = 2^MAX_TREE_DEPTH` notes, with `MAX_TREE_DEPTH = 20`; beyond that, `shield` and `privateTransfer` revert with `TreeFull`. An output commitment of 0 is rejected with `InvalidCommitment`, since the tree does not accept a 0 leaf. The circuits will prove membership for trees up to this depth: a note in a deeper tree could never be spent.

Clients rebuild the tree from the `NoteCreated` events, in `leafIndex` order, with the JavaScript version of the same tree ([`@zk-kit/lean-imt`](https://www.npmjs.com/package/@zk-kit/lean-imt)) and Poseidon.

### Encrypted notes

The owner of a new note needs its `amount` and `nonce` to spend it. The sender encrypts them for the recipient **off-chain**, and the contract publishes the result in `NoteCreated`. The contract never reads an encrypted note: it only checks its size and passes its hash to the proof.

- Every encrypted note is `ENCRYPTED_NOTE_SIZE = 88` bytes long (ephemeral public key 32, encrypted amount 8 and nonce 32, authentication tag 16), so that its size reveals nothing. Any other size is rejected with `InvalidEncryptedNote`.
- `hashEncryptedNote(encryptedNote)` (shield) and `hashEncryptedNotes(encryptedNote0, encryptedNote1)` (private transfer) return `keccak256(...) mod p`, a public input of the proof. They revert with `InvalidEncryptedNote` unless every note is 88 bytes long, since the notes are concatenated without their lengths. The circuit does not use this hash, but once proofs are real, it will be bound to the proof, so that nobody can swap the encrypted notes of a pending transaction. Keccak is enough since the circuit never recomputes it.
- The planned scheme is ECIES with X25519, HKDF-SHA256 and ChaCha20-Poly1305. The client library implementing it will come in a separate package:
  - **Keys.** `pk` is a Poseidon hash, not an encryption key. Each user also has an X25519 key pair, derived from the same secret: `encSk = HKDF(sk)` and `encPk = X25519(encSk)`. To receive notes, a user gives the address `(pk, encPk)`.
  - **Encryption.** For each note, the sender draws a **fresh ephemeral key pair**, derives a symmetric key from the X25519 shared secret, and encrypts `amount` and `nonce`. The layout has no room for a ChaCha20-Poly1305 nonce, so a fixed nonce is used; this is only safe because every note has its own ephemeral key. Reusing an ephemeral key, even for the two outputs of one transfer, would let anyone combine the two ciphertexts. The note's commitment is used as associated data, so that a ciphertext cannot be copied next to another commitment.
  - **Decryption.** A recipient tries to decrypt every encrypted note: a wrong authentication tag means the note is for someone else. A successful decryption gives `amount` and `nonce`; the recipient must then check that `Poseidon(DS_CMT, pk, amount, nonce)` equals the `commitment` of the same `NoteCreated` event. Without this check, an attacker could copy one of the recipient's past encrypted notes into a new transaction and make it look like a second payment.
- **Trust assumption:** nothing proves that an encrypted note really contains the `amount` and `nonce` of its commitment. A dishonest sender can publish 88 random bytes: the note exists, but its recipient can never spend it. Proving the encryption inside the circuit would be expensive, and Zcash does not do it either. A sender can only hurt the recipient they pay, so recipients should only treat a payment as received once they have decrypted it and checked its commitment.

Once proofs are real, a shield also hides its recipient: the depositor computes the commitment and the encrypted note, and proves that the commitment is well formed without revealing `pk` or `nonce`. The depositor's address is a public input of that proof, so that a pending shield cannot be replayed from another address. Only the depositor and the amount stay public, as for any ERC-20 deposit.

### Events

| Event                                               | Emitted by       | Use                                                                                                                                             |
| --------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `NoteCreated(commitment, leafIndex, encryptedNote)` | every new note   | Lets clients rebuild the Merkle tree (`leafIndex` is the note's position) and recipients find their notes by trying to decrypt `encryptedNote`. |
| `NullifierRevealed(nullifier)`                      | every spent note | Lets the owner check whether one of their notes has been spent.                                                                                 |
| `Shielded(from, amount)`                            | `shield`         | A deposit.                                                                                                                                      |
| `Unshielded(to, amount)`                            | `unshield`       | A withdrawal.                                                                                                                                   |

To check whether a note has been spent, compute its nullifier and look for it in `NullifierRevealed` events (or in the `nullifiers` mapping). This requires `sk`. For now, `sk` is revealed by the first spend of any of its notes: from then on, anyone can compute the nullifiers of all the notes of that key and see which ones are spent. Once zero-knowledge proofs hide `sk`, only the owner of a note will be able to link it to its nullifier.

### Poseidon libraries

Poseidon hashes come from [`poseidon-solidity`](https://github.com/vimwitch/poseidon-solidity). `PoseidonT3` (2 inputs), `PoseidonT4` (3 inputs) and `PoseidonT5` (4 inputs) are external libraries: they are too large to be copied into `ShieldedPool`, so each one is deployed on its own and linked to the pool at deployment. They are listed in `npmFilesToBuild` in `hardhat.config.ts` so that Hardhat compiles them. The Merkle tree also uses `PoseidonT3` for its nodes.

## Supported tokens

A `ShieldedPool` accepts a single ERC-20 token, fixed at deployment. Only standard ERC-20 tokens are supported (e.g. DAI, WETH):

- **Fee-on-transfer tokens** are rejected: `shield` checks that the pool received exactly the deposited amount.
- **Tokens that can enable a fee later** (e.g. USDT) and **rebasing tokens** (e.g. stETH, whose balances change without a transfer) are not supported. The pool could end up holding fewer tokens than the total amount of its notes, and the last notes could never be unshielded. `unshield` does not check the amount that leaves the pool: if it reverted instead, the funds would be stuck anyway.
- **Tokens with transfer hooks** (ERC-777) are not supported.

## Usage

### Running Tests

The tests use the SDK (`@zeth/sdk`, in `sdk/`), which must be compiled first. `npm test` does it for you:

```shell
npm test
```

`npm run coverage` and `npm run typecheck` also compile the SDK first. If you run `npx hardhat test` directly, compile the SDK before with `npm run build --workspace=@zeth/sdk`.

`test/SdkConsistency.ts` checks that the SDK computes exactly what the contract computes: constants, public keys, commitments, nullifiers, hashes of encrypted notes and Merkle roots. It also runs a shield and a private transfer with real encrypted notes, and checks that the recipient finds their note.

### Make a deployment to Sepolia

This project includes an Ignition module, `ignition/modules/ShieldedPool.ts`, that deploys a test token (`MockERC20`, mintable by anyone), the Poseidon libraries and a `ShieldedPool` linked to them. The same module is used locally and on Sepolia.

To run the deployment to a local chain:

```shell
npx hardhat ignition deploy ignition/modules/ShieldedPool.ts
```

To run the deployment to Sepolia, you need an account with funds to send the transaction. The provided Hardhat configuration includes a Configuration Variable called `SEPOLIA_PRIVATE_KEY`, which you can use to set the private key of the account you want to use.

You can set the `SEPOLIA_PRIVATE_KEY` variable using the `hardhat-keystore` plugin or by setting it as an environment variable.

To set the `SEPOLIA_PRIVATE_KEY` config variable using `hardhat-keystore`:

```shell
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
```

After setting the variable, you can run the deployment with the Sepolia network:

```shell
npx hardhat ignition deploy --network sepolia ignition/modules/ShieldedPool.ts
```
