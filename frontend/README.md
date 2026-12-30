# Zeth frontend

Next.js app to use the `ShieldedPool` contract from a browser wallet, with
[Reown AppKit](https://docs.reown.com), wagmi and viem. For now, it shows the
pool's token and the connected wallet's balance, and mints test tokens.

## Run it locally

1. Install the dependencies once, from the repository root: `npm install`.
2. Start a local node and deploy the pool, in `backend/`:

   ```shell
   npx hardhat node
   npx hardhat ignition deploy ignition/modules/ShieldedPool.ts \
     --network localhost
   ```

3. Copy `.env.example` to `.env.local` and fill it in:
   - `NEXT_PUBLIC_PROJECT_ID`: a project ID from dashboard.reown.com;
   - `NEXT_PUBLIC_CHAIN_ID`: `31337` for the local node, `11155111` for Sepolia;
   - `NEXT_PUBLIC_POOL_ADDRESS`: the `ShieldedPool` address printed by the
     deployment;
   - `NEXT_PUBLIC_POOL_DEPLOY_BLOCK` (optional, needed on Sepolia): the block of
     the deployment, where the note scan starts.
4. Start the app with `npm run dev`, and open http://localhost:3000.

In the wallet, add the local network (RPC `http://127.0.0.1:8545`, chain ID
`31337`) and import one of the accounts printed by `npx hardhat node`. After
restarting the node, reset the wallet's activity for this network: otherwise it
sends transactions with an outdated nonce.

## Scripts

- `npm run dev`, `npm run build`: build the SDK and copy the circuit artifacts
  to `public/circuits` first, then the app.
- `npm run lint`, `npm run typecheck`, `npm run format:check`: the checks run in
  CI.
