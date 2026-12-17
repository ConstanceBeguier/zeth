import { getAddress, parseAbi } from "viem";

// Chain of the deployment (see .env.local)
const chain = process.env.NEXT_PUBLIC_CHAIN_ID;
if (!chain || !/^[1-9][0-9]*$/.test(chain)) {
  throw new Error("NEXT_PUBLIC_CHAIN_ID is not set to a chain ID");
}
export const chainId = Number(chain);

// ShieldedPool address, from the Ignition deployment (see .env.local)
const pool = process.env.NEXT_PUBLIC_POOL_ADDRESS;
if (!pool) throw new Error("NEXT_PUBLIC_POOL_ADDRESS is not set");
export const poolAddress = getAddress(pool);

export const poolAbi = parseAbi(["function TOKEN() view returns (address)"]);

// MockERC20 only: anyone can mint
export const mintableTokenAbi = parseAbi([
  "function mint(address to, uint256 amount)",
]);
