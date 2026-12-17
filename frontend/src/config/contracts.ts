import { getAddress, parseAbi } from "viem";

// ShieldedPool address, from the Ignition deployment (see .env.local)
const pool = process.env.NEXT_PUBLIC_POOL_ADDRESS;
if (!pool) throw new Error("NEXT_PUBLIC_POOL_ADDRESS is not set");
export const poolAddress = getAddress(pool);

export const poolAbi = parseAbi(["function TOKEN() view returns (address)"]);

// MockERC20 only: anyone can mint
export const mintableTokenAbi = parseAbi([
  "function mint(address to, uint256 amount)",
]);
