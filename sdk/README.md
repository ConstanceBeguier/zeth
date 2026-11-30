# @zeth/sdk

TypeScript code shared by the Zeth frontend and the backend tests: Poseidon hashes, keys, notes, encryption and the Merkle tree. It is built step by step. For now it provides:

- `constants`: the protocol constants, equal to those of the `ShieldedPool` contract (`FIELD_SIZE`, `MAX_AMOUNT`, the domain separation tags, `ENCRYPTED_NOTE_SIZE`, `MAX_TREE_DEPTH`, `MAX_LEAVES`).
- `field`: field element checks (`isFieldElement`, `assertFieldElement`), a uniformly random field element drawn with the platform's secure random generator (`randomFieldElement`), and big-endian conversions between bytes and `bigint` (`bytesToBigInt`, `bigIntToBytes`).
- `poseidon`: `poseidon2`, `poseidon3` and `poseidon4`, the Poseidon hash with the circomlib parameters (same results as the circuits and the contract), built on [`poseidon-lite`](https://www.npmjs.com/package/poseidon-lite). Inputs must be field elements, otherwise they throw a `RangeError`.

## Usage

Install the dependencies from the repository root (npm workspaces), then, in `sdk/`:

```shell
npm run build      # compile to dist/
npm test           # run the tests (Mocha + Chai)
npm run typecheck
npm run format:check
```
