import { fileURLToPath } from "node:url";

import type { HardhatEthers } from "@nomicfoundation/hardhat-ethers/types";
import {
  type Note,
  type SolidityProof,
  proveShield,
  toSolidityProof,
} from "@zeth/sdk";
import { getBytes } from "ethers";

import type { ShieldedPool } from "../types/ethers-contracts/index.js";

// Trusted setup files of the shield circuit (scripts/setup_circuits.sh)
const SHIELD_ARTIFACTS = {
  wasm: fileURLToPath(
    new URL("../../circuits/artifacts/shield.wasm", import.meta.url),
  ),
  zkey: fileURLToPath(
    new URL("../../circuits/artifacts/shield.zkey", import.meta.url),
  ),
};

// Deploys the Poseidon libraries, the shield verifier (unless
// `shieldVerifierAddress` is given) and a pool for `tokenAddress`
export async function deployPool(
  ethers: HardhatEthers,
  tokenAddress: string,
  shieldVerifierAddress?: string,
): Promise<ShieldedPool> {
  const libraries: Record<string, string> = {};
  for (const name of ["PoseidonT3", "PoseidonT4", "PoseidonT5"]) {
    const library = await ethers.deployContract(name);
    libraries[name] = await library.getAddress();
  }
  shieldVerifierAddress ??= await (
    await ethers.deployContract("ShieldVerifier")
  ).getAddress();
  return ethers.deployContract(
    "ShieldedPool",
    [tokenAddress, shieldVerifierAddress],
    { libraries },
  );
}

// Returns a valid shield proof of `note` by `depositor` with `encryptedNote`,
// in the format of ShieldedPool.shield
export async function proveShieldForPool(
  note: Note,
  encryptedNote: string,
  depositor: string,
): Promise<SolidityProof> {
  const { proof } = await proveShield(
    note,
    getBytes(encryptedNote),
    depositor,
    SHIELD_ARTIFACTS,
  );
  return toSolidityProof(proof);
}

// snarkjs keeps worker threads alive, which would prevent Mocha from exiting:
// stop them once every test has run
after(async function () {
  await (
    globalThis as { curve_bn128?: { terminate(): Promise<void> } }
  ).curve_bn128?.terminate();
});
