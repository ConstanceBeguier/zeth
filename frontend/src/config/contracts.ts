import { getAddress, parseAbi } from "viem";

// ShieldedPool address, from the Ignition deployment (see .env.local)
const pool = process.env.NEXT_PUBLIC_POOL_ADDRESS;
if (!pool) throw new Error("NEXT_PUBLIC_POOL_ADDRESS is not set");
export const poolAddress = getAddress(pool);

// Where the note scan starts: public RPCs reject log queries from block 0
export const poolDeployBlock = BigInt(
  process.env.NEXT_PUBLIC_POOL_DEPLOY_BLOCK || 0,
);

export const poolAbi = parseAbi([
  "function TOKEN() view returns (address)",
  "function shield(uint256 commitment, uint256 amount, bytes encryptedNote, (uint256[2] a, uint256[2][2] b, uint256[2] c) proof)",
  "function privateTransfer(uint256 root, uint256[2] inputNullifiers, uint256[] outputCommitments, bytes[2] encryptedNotes, (uint256[2] a, uint256[2][2] b, uint256[2] c) proof)",
  "function unshield(uint256 root, uint256 nullifier, address receiver, uint256 amount, (uint256[2] a, uint256[2][2] b, uint256[2] c) proof)",
  "event NoteCreated(uint256 indexed commitment, uint256 leafIndex, bytes encryptedNote)",
  "event NullifierRevealed(uint256 indexed nullifier)",
]);

// MockERC20 only: anyone can mint
export const mintableTokenAbi = parseAbi([
  "function mint(address to, uint256 amount)",
]);
