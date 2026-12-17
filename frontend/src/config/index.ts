import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { hardhat, sepolia, type AppKitNetwork } from "@reown/appkit/networks";
import { cookieStorage, createStorage } from "wagmi";

// Reown project ID, from dashboard.reown.com (see .env.local)
const id = process.env.NEXT_PUBLIC_PROJECT_ID;
if (!id) throw new Error("NEXT_PUBLIC_PROJECT_ID is not set");
export const projectId: string = id;

// Chains the pool can be deployed on: Sepolia, and the local Hardhat node for
// development
const supportedNetworks: Record<number, AppKitNetwork> = {
  [sepolia.id]: sepolia,
  [hardhat.id]: hardhat,
};

// Chain of the deployment (see .env.local): the only network of the app
const chain = process.env.NEXT_PUBLIC_CHAIN_ID;
const network = chain && supportedNetworks[Number(chain)];
if (!network) {
  const known = Object.keys(supportedNetworks).join(", ");
  throw new Error(`NEXT_PUBLIC_CHAIN_ID must be one of ${known}`);
}
export const chainId = Number(network.id);
export const networks: [AppKitNetwork] = [network];

// Wallet state is kept in cookies, so that server rendering knows it
export const wagmiAdapter = new WagmiAdapter({
  storage: createStorage({ storage: cookieStorage }),
  ssr: true,
  projectId,
  networks,
});
