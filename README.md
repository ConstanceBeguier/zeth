# Zeth

Zeth is a privacy-preserving protocol built on Ethereum that enables private token transfers using zero-knowledge proofs (ZKPs) and cryptographic commitments.

## Repository layout

The repository is an npm workspace. Install every dependency once, from the root:

```shell
npm install
```

- [`backend/`](backend/README.md): the `ShieldedPool` smart contract, built with Hardhat 3.
- [`sdk/`](sdk/README.md): `@zeth/sdk`, the TypeScript code shared by the frontend and the backend tests.
- [`circuits/`](circuits/README.md): the circom circuits of the zero-knowledge proofs.

## Disclaimer

**⚠️ Warning: Experimental Software**

Zeth is an experimental academic project developed for educational and research purposes.

The protocol and its smart contracts have **not been audited** and may contain bugs, vulnerabilities, or security flaws that could result in the loss of funds.

**Do not use Zeth in production or with real assets.** Use it at your own risk.

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.
