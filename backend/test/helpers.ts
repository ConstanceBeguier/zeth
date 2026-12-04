import { fileURLToPath } from "node:url";

import type { HardhatEthers } from "@nomicfoundation/hardhat-ethers/types";
import {
  MerkleTree,
  type Note,
  type PrivateTransferPublicInputs,
  type SolidityProof,
  computeCommitment,
  provePrivateTransfer,
  proveShield,
  proveUnshield,
  toSolidityProof,
} from "@zeth/sdk";
import { getBytes } from "ethers";

import type { ShieldedPool } from "../types/ethers-contracts/index.js";

// Trusted setup files of `circuit` (scripts/setup_circuits.sh)
function artifacts(circuit: string) {
  const file = (extension: string) =>
    fileURLToPath(
      new URL(
        `../../circuits/artifacts/${circuit}.${extension}`,
        import.meta.url,
      ),
    );
  return { wasm: file("wasm"), zkey: file("zkey") };
}

// Deploys the Poseidon libraries, the shield, unshield and private transfer
// verifiers (unless their address is given) and a pool for `tokenAddress`
export async function deployPool(
  ethers: HardhatEthers,
  tokenAddress: string,
  verifiers: {
    shieldVerifier?: string;
    unshieldVerifier?: string;
    privateTransferVerifier?: string;
  } = {},
): Promise<ShieldedPool> {
  const libraries: Record<string, string> = {};
  for (const name of ["PoseidonT3", "PoseidonT4", "PoseidonT5"]) {
    const library = await ethers.deployContract(name);
    libraries[name] = await library.getAddress();
  }
  const deploy = async (name: string) =>
    (await ethers.deployContract(name)).getAddress();
  const shieldVerifier =
    verifiers.shieldVerifier ?? (await deploy("ShieldVerifier"));
  const unshieldVerifier =
    verifiers.unshieldVerifier ?? (await deploy("UnshieldVerifier"));
  const privateTransferVerifier =
    verifiers.privateTransferVerifier ??
    (await deploy("PrivateTransferVerifier"));
  return ethers.deployContract(
    "ShieldedPool",
    [tokenAddress, shieldVerifier, unshieldVerifier, privateTransferVerifier],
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
    artifacts("shield"),
  );
  return toSolidityProof(proof);
}

// The pool's tree, rebuilt from its NoteCreated events
export async function poolTree(pool: ShieldedPool): Promise<MerkleTree> {
  const events = await pool.queryFilter(pool.filters.NoteCreated());
  return MerkleTree.fromNoteCreatedEvents(
    events.map((event) => ({
      commitment: event.args.commitment,
      leafIndex: event.args.leafIndex,
    })),
  );
}

// Returns a valid unshield proof of `note`, owned by `sk`, to `receiver`, in the
// format of ShieldedPool.unshield, and the root it is for: the pool's current
// root
export async function proveUnshieldForPool(
  pool: ShieldedPool,
  note: Note,
  sk: bigint,
  receiver: string,
): Promise<{ root: bigint; proof: SolidityProof }> {
  const tree = await poolTree(pool);
  const merkleProof = tree.generateProof(tree.indexOf(computeCommitment(note)));
  const { proof } = await proveUnshield(
    note,
    sk,
    merkleProof,
    receiver,
    artifacts("unshield"),
  );
  return { root: merkleProof.root, proof: toSolidityProof(proof) };
}

// Returns a valid private transfer proof that `sk` spends `inputs` and creates
// `outputs` with `encryptedNotes`, in the format of ShieldedPool.privateTransfer,
// and its public inputs. The inputs are proven to be in `tree` (the pool's
// current tree by default)
export async function proveTransferForPool(
  pool: ShieldedPool,
  sk: bigint,
  inputs: [Note, Note],
  outputs: [Note, Note],
  encryptedNotes: [string, string],
  tree?: MerkleTree,
): Promise<{
  publicInputs: PrivateTransferPublicInputs;
  proof: SolidityProof;
}> {
  tree ??= await poolTree(pool);
  const proofOf = (note: Note) =>
    tree.generateProof(tree.indexOf(computeCommitment(note)));
  const { proof, publicInputs } = await provePrivateTransfer(
    sk,
    inputs,
    [proofOf(inputs[0]), proofOf(inputs[1])],
    outputs,
    [getBytes(encryptedNotes[0]), getBytes(encryptedNotes[1])],
    artifacts("private_transfer"),
  );
  return { publicInputs, proof: toSolidityProof(proof) };
}

// snarkjs keeps worker threads alive, which would prevent Mocha from exiting:
// stop them once every test has run
after(async function () {
  await (
    globalThis as { curve_bn128?: { terminate(): Promise<void> } }
  ).curve_bn128?.terminate();
});
