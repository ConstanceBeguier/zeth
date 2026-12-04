// Groth16 proofs of the circuits (circuits/src), built with snarkjs. The files
// of each circuit's trusted setup are in circuits/artifacts.
import { groth16 } from "snarkjs";

import { hashEncryptedNote } from "./encryption.ts";
import { isFieldElement } from "./field.ts";
import { MAX_TREE_DEPTH } from "./constants.ts";
import { type MerkleProof, MerkleTree } from "./merkle.ts";
import { type Note, computeCommitment, computeNoteNullifier } from "./note.ts";

/** A Groth16 proof, in the snarkjs format. */
export interface Groth16Proof {
  pi_a: string[];
  pi_b: string[][];
  pi_c: string[];
  protocol: string;
  curve: string;
}

/** A Groth16 verification key (the `<circuit>.vkey.json` file). */
export type VerificationKey = object;

/**
 * Files needed to prove with a circuit: a path (Node.js), a URL (browsers) or
 * the file's content.
 */
export interface ProvingArtifacts {
  /** Compiled circuit: `<circuit>.wasm` */
  wasm: string | Uint8Array;
  /** Proving key: `<circuit>.zkey` */
  zkey: string | Uint8Array;
}

/** Public inputs of the shield circuit, as the contract computes them. */
export interface ShieldPublicInputs {
  commitment: bigint;
  amount: bigint;
  encryptedNoteHash: bigint;
  /** Address of the depositor, as a number */
  depositor: bigint;
}

/** A shield proof and its public inputs. */
export interface ShieldProof {
  proof: Groth16Proof;
  publicInputs: ShieldPublicInputs;
}

/** Public inputs of the unshield circuit, as the contract computes them. */
export interface UnshieldPublicInputs {
  /** Root of the Merkle tree the note is proven to be in */
  root: bigint;
  nullifier: bigint;
  amount: bigint;
  /** Address receiving the tokens, as a number */
  receiver: bigint;
}

/** An unshield proof and its public inputs. */
export interface UnshieldProof {
  proof: Groth16Proof;
  publicInputs: UnshieldPublicInputs;
}

/** A Groth16 proof in the format of the Solidity verifiers. */
export interface SolidityProof {
  a: [bigint, bigint];
  b: [[bigint, bigint], [bigint, bigint]];
  c: [bigint, bigint];
}

/**
 * Converts a snarkjs proof to the format of the Solidity verifiers. The two
 * coordinates of each element of b are swapped: snarkjs and the verifiers do
 * not order them the same way.
 */
export function toSolidityProof(proof: Groth16Proof): SolidityProof {
  const [a, b, c] = [proof.pi_a, proof.pi_b, proof.pi_c];
  return {
    a: [BigInt(a[0]), BigInt(a[1])],
    b: [
      [BigInt(b[0][1]), BigInt(b[0][0])],
      [BigInt(b[1][1]), BigInt(b[1][0])],
    ],
    c: [BigInt(c[0]), BigInt(c[1])],
  };
}

/**
 * Returns `address` as a number. Throws a RangeError unless it is a non-zero
 * address: `0x` followed by 40 hexadecimal digits.
 */
function addressToBigInt(address: string, name: string): bigint {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address) || BigInt(address) === 0n) {
    throw new RangeError(`invalid ${name} address: ${address}`);
  }
  return BigInt(address);
}

/** Computes a Groth16 proof of the circuit for `input`. */
async function prove(
  input: Record<string, bigint | bigint[]>,
  artifacts: ProvingArtifacts,
): Promise<Groth16Proof> {
  const signals = Object.fromEntries(
    Object.entries(input).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.map(String) : String(value),
    ]),
  );
  const { proof } = await groth16.fullProve(
    signals,
    artifacts.wasm,
    artifacts.zkey,
  );
  return proof;
}

/**
 * Returns whether `proof` is valid for `publicInputs` (in the circuit's
 * order), as the verifier contracts do: public inputs that are not field
 * elements and malformed proofs are rejected.
 */
async function verify(
  verificationKey: VerificationKey,
  publicInputs: bigint[],
  proof: Groth16Proof,
): Promise<boolean> {
  if (!publicInputs.every(isFieldElement)) {
    return false;
  }
  try {
    return await groth16.verify(
      verificationKey,
      publicInputs.map(String),
      proof,
    );
  } catch {
    return false;
  }
}

/**
 * Proves that `note` is a valid shield of `note.amount` tokens by `depositor`,
 * with `encryptedNote` as its encrypted note. Throws a RangeError if the
 * contract would reject the shield: invalid note, amount of 0, encrypted note
 * that is not 88 bytes long, or invalid address.
 */
export async function proveShield(
  note: Note,
  encryptedNote: Uint8Array,
  depositor: string,
  artifacts: ProvingArtifacts,
): Promise<ShieldProof> {
  if (note.amount === 0n) {
    throw new RangeError("a shield's amount must not be 0");
  }
  const publicInputs: ShieldPublicInputs = {
    commitment: computeCommitment(note),
    amount: note.amount,
    encryptedNoteHash: hashEncryptedNote(encryptedNote),
    depositor: addressToBigInt(depositor, "depositor"),
  };
  const proof = await prove(
    { ...publicInputs, pk: note.pk, nonce: note.nonce },
    artifacts,
  );
  return { proof, publicInputs };
}

/**
 * Returns whether `proof` is a valid shield proof for `publicInputs`, as the
 * verifier contract does. The other checks of ShieldedPool.shield (for
 * example, a non-zero amount) are not repeated.
 */
export async function verifyShieldProof(
  verificationKey: VerificationKey,
  { proof, publicInputs }: ShieldProof,
): Promise<boolean> {
  const { commitment, amount, encryptedNoteHash, depositor } = publicInputs;
  return verify(
    verificationKey,
    [commitment, amount, encryptedNoteHash, depositor],
    proof,
  );
}

/**
 * Proves that `sk` owns `note`, that `merkleProof` (from
 * MerkleTree.generateProof) shows it is in the tree, and binds `receiver`.
 * The contract accepts the proof only if `merkleProof.root` is one of its
 * known roots. Throws if the contract would reject the unshield: `sk` does not
 * own the note, invalid note or key, Merkle proof that is not for this note or
 * is invalid, or invalid receiver address.
 */
export async function proveUnshield(
  note: Note,
  sk: bigint,
  merkleProof: MerkleProof,
  receiver: string,
  artifacts: ProvingArtifacts,
): Promise<UnshieldProof> {
  const nullifier = computeNoteNullifier(note, sk);
  if (merkleProof.leaf !== computeCommitment(note)) {
    throw new Error("the Merkle proof is not for this note");
  }
  // Also rejects more than MAX_TREE_DEPTH siblings
  if (!MerkleTree.verifyProof(merkleProof)) {
    throw new Error("invalid Merkle proof");
  }
  const publicInputs: UnshieldPublicInputs = {
    root: merkleProof.root,
    nullifier,
    amount: note.amount,
    receiver: addressToBigInt(receiver, "receiver"),
  };
  const { siblings } = merkleProof;
  const proof = await prove(
    {
      ...publicInputs,
      sk,
      nonce: note.nonce,
      depth: BigInt(siblings.length),
      index: BigInt(merkleProof.index),
      // The circuit takes MAX_TREE_DEPTH siblings: padded with zeros
      siblings: [
        ...siblings,
        ...Array<bigint>(MAX_TREE_DEPTH - siblings.length).fill(0n),
      ],
    },
    artifacts,
  );
  return { proof, publicInputs };
}

/**
 * Returns whether `proof` is a valid unshield proof for `publicInputs`, as the
 * verifier contract does. It does not check that the root is one the contract
 * knows, nor that the nullifier has not been revealed.
 */
export async function verifyUnshieldProof(
  verificationKey: VerificationKey,
  { proof, publicInputs }: UnshieldProof,
): Promise<boolean> {
  const { root, nullifier, amount, receiver } = publicInputs;
  return verify(verificationKey, [root, nullifier, amount, receiver], proof);
}
