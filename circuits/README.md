# @zeth/circuits

Circom circuits of Zeth, built with [circom](https://docs.circom.io/) and [circomlib](https://github.com/iden3/circomlib).

## Field

Circuits work over the BN254 scalar field (circom's `bn128` prime, passed with `--prime bn128`), of size `FIELD_SIZE = 21888242871839275222246405745257275088548364400416034343698204186575808495617`, like the contract, the SDK and the Groth16 verifier. Every signal is a field element and all arithmetic is modulo `FIELD_SIZE`:

- inputs need no `< FIELD_SIZE` check in the circuits, only values that must stay small (amounts) get a range check;
- since `x` and `x + FIELD_SIZE` are the same element, the contract and the verifier reject public inputs that are not field elements.

## Layout

- `src/`: the circuits.
  - `shield.circom`: proves that a shield's commitment is `Poseidon(DS_CMT, pk, amount, nonce)` without revealing `pk` or `nonce`, with `pk != 0` and `amount < 2^64`. Public inputs, in this order: `commitment`, `amount`, `encryptedNoteHash`, `depositor`. The last two are not used by the circuit, but they are bound to the proof, so that a pending shield cannot be replayed from another address or with another encrypted note.
  - `private_transfer.circom` and `unshield.circom` will come next.
- `test/`: the tests of each circuit, and `helpers.ts`, which compiles a circuit for a test.

## Usage

Install the dependencies from the repository root (npm workspaces). The tests need:

- the `circom` compiler, version 2.2.3, in the `PATH` ([releases](https://github.com/iden3/circom/releases));
- Node.js 22.18 or later, since the tests run the TypeScript sources directly.

Then, in `circuits/`:

```shell
npm test           # compile the test circuits and check their witnesses
npm run typecheck
npm run format:check
```

## Static analysis

CI runs `scripts/check_circom_circuits.sh` (at the repository root), which you can also run locally. It fails on any finding of:

- `circom --inspect`, e.g. a signal in no constraint, such as a public input that would not be bound to the proof;
- [circomspect](https://github.com/trailofbits/circomspect) 0.9.0, except CS0017 ("intermediate signals should occur in at least two constraints") on the binding constraints `signal s <== x * x;` of the inputs listed in the circuit's `// @unused-public-inputs` tag: public inputs that the circuit does not use, only binds to the proof.

It needs circom, circomspect (`cargo install circomspect --version 0.9.0 --locked`) and `jq`.
