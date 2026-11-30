# @zeth/sdk

TypeScript code shared by the Zeth frontend and the backend tests: Poseidon hashes, keys, notes, encryption and the Merkle tree. It is built step by step; for now it exports nothing.

## Usage

Install the dependencies from the repository root (npm workspaces), then, in `sdk/`:

```shell
npm run build      # compile to dist/
npm test           # run the tests (Mocha + Chai)
npm run typecheck
npm run format:check
```
