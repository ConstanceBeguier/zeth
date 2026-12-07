# @zeth/circuits

Circom circuits of Zeth, built with [circom](https://docs.circom.io/) and
[circomlib](https://github.com/iden3/circomlib).

## Field

Circuits work over the BN254 scalar field (circom's `bn128` prime, passed with
`--prime bn128`), like the contract, the SDK and the Groth16 verifier, of size
`FIELD_SIZE`:

```
21888242871839275222246405745257275088548364400416034343698204186575808495617
```

Every signal is a field element and all arithmetic is modulo `FIELD_SIZE`:

- inputs need no `< FIELD_SIZE` check in the circuits, only values that must
  stay small (amounts) get a range check;
- since `x` and `x + FIELD_SIZE` are the same element, the contract and the
  verifier reject public inputs that are not field elements.

## Layout

- `src/`: the circuits.
  - `shield.circom`: proves that a shield's commitment is
    `Poseidon(DS_CMT, pk, amount, nonce)` without revealing `pk` or `nonce`,
    with `pk != 0` and `amount < 2^64`. Public inputs, in this order:
    `commitment`, `amount`, `encryptedNoteHash`, `depositor`. The last two are
    not used by the circuit, but they are bound to the proof, so that a pending
    shield cannot be replayed from another address or with another encrypted
    note.
  - `unshield.circom`: proves that the note `(pk, amount, nonce)`, owned by `sk`
    (`pk = Poseidon(DS_SK, sk)`, `sk != 0`), is a leaf of the Merkle tree of
    root `root` and has nullifier `nullifier = Poseidon(DS_NF, cm, sk)`, without
    revealing `sk`, the note or its position. Public inputs, in this order:
    `root`, `nullifier`, `amount`, `receiver`; `receiver` is only bound to the
    proof, so that a pending unshield cannot be replayed to another address. The
    Merkle proof is the SDK's (`MerkleTree.generateProof`): its siblings padded
    with zeros to `MAX_TREE_DEPTH = 20`, their number (`depth`) and their path
    bits (`index`), checked with zk-kit's
    [`BinaryMerkleRoot`][binary-merkle-root] template. That template returns 0
    for a depth above 20, so the circuit also requires `depth <= 20`.
  - `private_transfer.circom`: proves that `sk` (`!= 0`) owns two notes of the
    Merkle tree of root `root`, whose nullifiers are `nullifiers`, and that
    `commitments` are the commitments of two new notes (`pk != 0`) of the same
    total amount, with every amount `< 2^64` so that the sums cannot wrap around
    modulo `FIELD_SIZE`. It reveals neither `sk`, nor the notes, nor their
    positions. Public inputs, in this order: `root`, `nullifiers[0]`,
    `nullifiers[1]`, `commitments[0]`, `commitments[1]`, `encryptedNotesHash`;
    `encryptedNotesHash` is only bound to the proof, so that nobody can swap the
    encrypted notes of a pending transfer. Both inputs are proven against the
    same root, with Merkle proofs in the same format as `unshield.circom`. The
    contract rejects two equal nullifiers, which is how it rejects a note spent
    twice in the same transfer.
- `test/`: the tests of each circuit, and `helpers.ts`, which compiles a circuit
  for a test.
- `artifacts/`: the files of each circuit's trusted setup, used by the SDK to
  prove and verify: compiled circuit (`<circuit>.wasm`), proving key
  (`<circuit>.zkey`) and verification key (`<circuit>.vkey.json`).

## Trusted setup

`scripts/setup_circuits.sh` (at the repository root) writes `artifacts/`; rerun
it after any change to a circuit, for this circuit only (e.g.
`scripts/setup_circuits.sh unshield`) so that the keys of the other circuits do
not change. CI runs `scripts/setup_circuits.sh --check`, which writes nothing
and fails unless `artifacts/` matches the current circuits: same compiled
circuit, proving key built from the circuit and the Powers of Tau
(`snarkjs zkey verify`), verification key of that proving key. Phase 1 is the
[Perpetual Powers of Tau][ppot] of PSE, for up to 2^15 constraints, checked
against a pinned SHA-256. Phase 2 has a single random contribution, so whoever
ran the script could forge proofs: **these keys are for development only**, a
real deployment needs a multi-party ceremony.

## Usage

Install the dependencies from the repository root (npm workspaces). The tests
need:

- the `circom` compiler, version 2.2.3, in the `PATH`
  ([releases](https://github.com/iden3/circom/releases));
- Node.js 22.18 or later, since the tests run the TypeScript sources directly.

Then, in `circuits/`:

```shell
npm test           # compile the test circuits and check their witnesses
npm run typecheck
npm run format:check
```

## Static analysis

CI runs `scripts/check_circom_circuits.sh` (at the repository root), which you
can also run locally. It fails on any finding of:

- `circom --inspect`, e.g. a signal in no constraint, such as a public input
  that would not be bound to the proof;
- [circomspect](https://github.com/trailofbits/circomspect) 0.9.0, except CS0017
  ("intermediate signals should occur in at least two constraints") on the
  binding constraints `signal s <== x * x;` of the inputs listed in the
  circuit's `// @unused-public-inputs` tag: public inputs that the circuit does
  not use, only binds to the proof.

It needs circom, circomspect
(`cargo install circomspect --version 0.9.0 --locked`) and `jq`.

[binary-merkle-root]:
  https://github.com/privacy-scaling-explorations/zk-kit.circom
[ppot]: https://github.com/privacy-scaling-explorations/perpetualpowersoftau
