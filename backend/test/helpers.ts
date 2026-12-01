import type { HardhatEthers } from "@nomicfoundation/hardhat-ethers/types";

import type { ShieldedPool } from "../types/ethers-contracts/index.js";

// Deploys the Poseidon libraries and a pool for `tokenAddress`, linked to them
export async function deployPool(
  ethers: HardhatEthers,
  tokenAddress: string,
): Promise<ShieldedPool> {
  const libraries: Record<string, string> = {};
  for (const name of ["PoseidonT3", "PoseidonT4", "PoseidonT5"]) {
    const library = await ethers.deployContract(name);
    libraries[name] = await library.getAddress();
  }
  return ethers.deployContract("ShieldedPool", [tokenAddress], { libraries });
}
