import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { hardhat, sepolia, type AppKitNetwork } from "@reown/appkit/networks";
import { cookieStorage, createStorage } from "wagmi";

// Reown project ID, from dashboard.reown.com (see .env.local)
const id = process.env.NEXT_PUBLIC_PROJECT_ID;
if (!id) throw new Error("NEXT_PUBLIC_PROJECT_ID is not set");
export const projectId: string = id;

// Sepolia, and the local Hardhat node for development
export const networks: [AppKitNetwork, ...AppKitNetwork[]] = [sepolia, hardhat];

// Wallet state is kept in cookies, so that server rendering knows it
export const wagmiAdapter = new WagmiAdapter({
  storage: createStorage({ storage: cookieStorage }),
  ssr: true,
  projectId,
  networks,
});
