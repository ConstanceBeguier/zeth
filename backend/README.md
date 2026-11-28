# Zeth backend

Smart contracts of Zeth, built with Hardhat 3. Tests use `mocha` and ethers.js.

## ShieldedPool

`ShieldedPool` holds a single ERC-20 token and keeps track of **notes**. A note is a tuple `(pk, amount, nonce)`:

- `pk = Poseidon(DS_SK, sk)` is the owner's public key, derived from a secret key `sk`.
- `amount` is an amount of tokens, at most `2^64 - 1`.
- `nonce` is a random number that makes each note unique.

The contract only stores the **commitment** of each note, `cm = Poseidon(DS_CMT, pk, amount, nonce)`, as a leaf of a Merkle tree (see below), and rejects a commitment that already exists. Spending a note requires its secret key (`pk` must equal `Poseidon(DS_SK, sk)`) and reveals its **nullifier** `nf = Poseidon(DS_NF, cm, sk)`. The contract stores the nullifiers it has seen and rejects any nullifier revealed twice, which prevents double spending.

| Function                                                     | What it does                                                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `shield(note)`                                               | Deposits `note.amount` tokens and creates `note`.                                  |
| `privateTransfer(inputNullifiers, outputCommitments, proof)` | Spends two notes of the same owner and creates two notes of the same total amount. |
| `unshield(nullifier, receiver, amount, proof)`               | Spends a note and sends its whole `amount` to `receiver`.                          |

### Public inputs and proofs

The spending functions take the **public inputs** of a zero-knowledge proof (nullifiers, output commitments, amount, receiver) and a **proof**. The contract relies on the public inputs alone to prevent double spending: it checks that they are field elements (and that the unshield amount is at most `2^64 - 1`), that the nullifiers have never been revealed and that the output commitments are new, then verifies the proof, then updates its state. For now it also reads two things from the proof: the output notes, which `NoteCreated` publishes in clear until notes are encrypted, and the spent notes, whose existence it checks by looking them up in the Merkle tree until it is checked with a Merkle membership proof. The range checks matter for real proofs: a verifier working modulo `p` could accept `nf + p` as `nf`, which is not in the `nullifiers` mapping, and let a note be spent twice.

For now, the proof is a struct holding the **private inputs in clear**, and the contract verifies it by redoing the computations of the future circuit:

| Proof                  | Private inputs            | What the contract checks                                                                                                                                             |
| ---------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PrivateTransferProof` | `sk`, `inputs`, `outputs` | `sk` owns both input notes, the notes exist, their nullifiers and the output commitments match the public inputs, and inputs and outputs have the same total amount. |
| `UnshieldProof`        | `sk`, `note`              | `sk` owns the note, the note exists, and its nullifier and amount match the public inputs.                                                                           |

A proof that does not match the public inputs is rejected with `InvalidProof`. Once zero-knowledge proofs are added, these structs will be replaced by real proofs, checked by a verifier contract, and the existence check will become a Merkle membership proof.

> **⚠️ Work in progress:** for now, the proof is in clear, so spending a note reveals `sk`, `amount` and `nonce` in the transaction. Anyone who sees them can spend all the notes of that key. In the same way, a pending `unshield` can be copied with another `receiver` and sent first, since nothing binds the receiver to the proof yet. Zero-knowledge proofs will remove both problems.

> **Compute keys and nullifiers locally.** `derivePublicKey(sk)` and `computeNullifier(cm, sk)` are public functions of the contract, but a client must never call them through an RPC node: the call would send `sk` to the node provider, even without a transaction. Clients should compute them locally with a JavaScript Poseidon implementation. The tests call these functions only because they run on a local Hardhat network.

> **Shields can be front-run.** A pending `shield(note)` is visible in the mempool. Anyone can send the same call first: the victim's transaction then reverts with `DuplicateCommitment`. The attacker gains nothing, since they pay the deposit themselves and the note goes to the victim's `pk`. The victim only has to retry with a new nonce. This stays true once zero-knowledge proofs are added, because shields are public by design.
>
> For now, a pending `privateTransfer` can be blocked the same way: its outputs `(pk, amount, nonce)` are visible, so anyone can `shield` one of them first. This will disappear with zero-knowledge proofs, since outputs will only be commitments.

### Merkle tree

Every commitment is inserted as a leaf of a **Lean Incremental Merkle Tree** ([zk-kit `LeanIMT`](https://www.npmjs.com/package/@zk-kit/lean-imt.sol)), whose internal nodes are `Poseidon(left, right)`. Unlike a classic fixed-depth tree, its depth grows with the number of leaves, and a node without a sibling is moved up without being hashed. An insertion is therefore much cheaper: about 220k gas for a `shield` instead of about 730k with a fixed tree of depth 20.

- `currentRoot()` returns the current root (0 while the tree is empty), and `knownRoots(root)` tells whether `root` was the root of the tree after a transaction. Since `privateTransfer` inserts its two outputs at once, the root after its first output only is never recorded: clients must use the roots reached after whole transactions. Future proofs will be able to refer to any known root, so that a proof does not become invalid when another transaction inserts a note first.
- `commitments(cm)` tells whether a note with this commitment was ever created. The tree itself rejects duplicate leaves.
- `privateTransfer` inserts its two output commitments at once, which is why `outputCommitments` is a dynamic array that must hold exactly two elements (`InvalidOutputCount`).
- The tree may hold at most `MAX_LEAVES = 2^MAX_TREE_DEPTH` notes, with `MAX_TREE_DEPTH = 20`; beyond that, `shield` and `privateTransfer` revert with `TreeFull`. An output commitment of 0 is rejected with `InvalidCommitment`, since the tree does not accept a 0 leaf. The circuits will prove membership for trees up to this depth: a note in a deeper tree could never be spent.

Clients rebuild the tree from the `NoteCreated` events, in `leafIndex` order, with the JavaScript version of the same tree ([`@zk-kit/lean-imt`](https://www.npmjs.com/package/@zk-kit/lean-imt)) and Poseidon.

### Events

| Event                                                   | Emitted by       | Use                                                                                                                                                                                              |
| ------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NoteCreated(commitment, leafIndex, pk, amount, nonce)` | every new note   | Lets clients rebuild the Merkle tree (`leafIndex` is the note's position) and the owner find the notes sent to their `pk` (indexed), with everything they need to spend them besides their `sk`. |
| `NullifierRevealed(nullifier)`                          | every spent note | Lets the owner check whether one of their notes has been spent.                                                                                                                                  |
| `Shielded(from, pk, amount, nonce)`                     | `shield`         | A deposit, with the note's fields (the commitment is in `NoteCreated`).                                                                                                                          |
| `Unshielded(to, amount)`                                | `unshield`       | A withdrawal.                                                                                                                                                                                    |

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

To run all the tests in the project, execute the following command:

```shell
npx hardhat test
```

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
