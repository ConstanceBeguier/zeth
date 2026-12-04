// Groth16 proofs of the circuits (circuits/src), built with snarkjs. The files
// of each circuit's trusted setup are in circuits/artifacts.
import { groth16 } from "snarkjs";

import { hashEncryptedNote, hashEncryptedNotes } from "./encryption.ts";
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

/** Public inputs of the private transfer circuit, as the contract computes them. */
export interface PrivateTransferPublicInputs {
  /** Root of the Merkle tree both spent notes are proven to be in */
  root: bigint;
  /** Nullifiers of the two spent notes */
  nullifiers: [bigint, bigint];
  /** Commitments of the two new notes */
  commitments: [bigint, bigint];
  /** hashEncryptedNotes of the two new notes' encrypted notes */
  encryptedNotesHash: bigint;
}

/** A private transfer proof and its public inputs. */
export interface PrivateTransferProof {
  proof: Groth16Proof;
  publicInputs: PrivateTransferPublicInputs;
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

/** Value of a circuit input: a field element or an array of them. */
type Signal = bigint | Signal[];

/** Converts a circuit input to the strings snarkjs expects. */
function toStrings(value: Signal): string | unknown[] {
  return Array.isArray(value) ? value.map(toStrings) : String(value);
}

/** Computes a Groth16 proof of the circuit for `input`. */
async function prove(
  input: Record<string, Signal>,
  artifacts: ProvingArtifacts,
): Promise<Groth16Proof> {
  const signals = Object.fromEntries(
    Object.entries(input).map(([name, value]) => [name, toStrings(value)]),
  );
  const { proof } = await groth16.fullProve(
    signals,
    artifacts.wasm,
    artifacts.zkey,
  );
  return proof;
}

/**
 * Stops the worker threads snarkjs starts to prove and verify. In Node.js, call
 * it once done with proofs, or the process does not exit. Await every pending
 * proof and verification first: they share these threads. A later proof or
 * verification starts them again.
 */
export async function terminateProver(): Promise<void> {
  await (
    globalThis as { curve_bn128?: { terminate(): Promise<void> } | null }
  ).curve_bn128?.terminate();
}

/**
 * Returns the circuit inputs of `merkleProof`, the proof that `note` is in the
 * tree: its number of siblings, its path bits and its siblings, padded with
 * zeros to MAX_TREE_DEPTH. Throws an Error if the proof is not for this note
 * or is invalid (including more than MAX_TREE_DEPTH siblings, or an index that
 * does not fit in that many path bits).
 */
function merkleProofInputs(note: Note, merkleProof: MerkleProof) {
  if (merkleProof.leaf !== computeCommitment(note)) {
    throw new Error("the Merkle proof is not for this note");
  }
  // MerkleTree.verifyProof only reads the low bits of the index, but the
  // circuit takes all of them
  const { index, siblings } = merkleProof;
  if (
    siblings.length > MAX_TREE_DEPTH ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= 2 ** siblings.length ||
    !MerkleTree.verifyProof(merkleProof)
  ) {
    throw new Error("invalid Merkle proof");
  }
  return {
    depth: BigInt(siblings.length),
    index: BigInt(index),
    siblings: [
      ...siblings,
      ...Array<bigint>(MAX_TREE_DEPTH - siblings.length).fill(0n),
    ],
  };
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
  const merkleInputs = merkleProofInputs(note, merkleProof);
  const publicInputs: UnshieldPublicInputs = {
    root: merkleProof.root,
    nullifier,
    amount: note.amount,
    receiver: addressToBigInt(receiver, "receiver"),
  };
  const proof = await prove(
    { ...publicInputs, sk, nonce: note.nonce, ...merkleInputs },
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

/**
 * Proves that `sk` owns `inputs`, that `merkleProofs` (from
 * MerkleTree.generateProof, for the same root) show they are in the tree, and
 * that `outputs` have the same total amount. Binds `encryptedNotes`, the
 * outputs' encrypted notes, in this order. The contract accepts the proof only
 * if the root is one of its known roots. Throws if the contract would reject
 * the transfer: `sk` does not own an input, the same note is spent twice,
 * invalid note or key, Merkle proofs that are invalid, not for these notes or
 * for different roots, two equal outputs or an output equal to an input,
 * unbalanced amounts, or encrypted notes that are not 88 bytes long. It does
 * not check that the inputs are unspent, nor that an output is not already
 * elsewhere in the tree: the contract also rejects those.
 */
export async function provePrivateTransfer(
  sk: bigint,
  inputs: [Note, Note],
  merkleProofs: [MerkleProof, MerkleProof],
  outputs: [Note, Note],
  encryptedNotes: [Uint8Array, Uint8Array],
  artifacts: ProvingArtifacts,
): Promise<PrivateTransferProof> {
  const nullifiers: [bigint, bigint] = [
    computeNoteNullifier(inputs[0], sk),
    computeNoteNullifier(inputs[1], sk),
  ];
  if (nullifiers[0] === nullifiers[1]) {
    throw new Error("the same note cannot be spent twice");
  }
  const merkleInputs = [
    merkleProofInputs(inputs[0], merkleProofs[0]),
    merkleProofInputs(inputs[1], merkleProofs[1]),
  ];
  if (merkleProofs[0].root !== merkleProofs[1].root) {
    throw new Error("the Merkle proofs must be for the same root");
  }
  const commitments: [bigint, bigint] = [
    computeCommitment(outputs[0]),
    computeCommitment(outputs[1]),
  ];
  // The contract rejects a commitment that is already in the tree
  if (
    commitments[0] === commitments[1] ||
    commitments.some((commitment) =>
      merkleProofs.some((merkleProof) => merkleProof.leaf === commitment),
    )
  ) {
    throw new Error("the outputs must be new notes");
  }
  if (
    inputs[0].amount + inputs[1].amount !==
    outputs[0].amount + outputs[1].amount
  ) {
    throw new RangeError("inputs and outputs must have the same total amount");
  }
  const publicInputs: PrivateTransferPublicInputs = {
    root: merkleProofs[0].root,
    nullifiers,
    commitments,
    encryptedNotesHash: hashEncryptedNotes(...encryptedNotes),
  };
  const proof = await prove(
    {
      ...publicInputs,
      sk,
      inAmounts: inputs.map((note) => note.amount),
      inNonces: inputs.map((note) => note.nonce),
      inDepths: merkleInputs.map((merkle) => merkle.depth),
      inIndexes: merkleInputs.map((merkle) => merkle.index),
      inSiblings: merkleInputs.map((merkle) => merkle.siblings),
      outPks: outputs.map((note) => note.pk),
      outAmounts: outputs.map((note) => note.amount),
      outNonces: outputs.map((note) => note.nonce),
    },
    artifacts,
  );
  return { proof, publicInputs };
}

/**
 * Returns whether `proof` is a valid private transfer proof for
 * `publicInputs`, as the verifier contract does. It does not check that the
 * root is one the contract knows, nor that the nullifiers have not been
 * revealed.
 */
export async function verifyPrivateTransferProof(
  verificationKey: VerificationKey,
  { proof, publicInputs }: PrivateTransferProof,
): Promise<boolean> {
  const { root, nullifiers, commitments, encryptedNotesHash } = publicInputs;
  return verify(
    verificationKey,
    [root, ...nullifiers, ...commitments, encryptedNotesHash],
    proof,
  );
}
