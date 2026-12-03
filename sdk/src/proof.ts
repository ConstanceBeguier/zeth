// Groth16 proofs of the circuits (circuits/src), built with snarkjs. The files
// of each circuit's trusted setup are in circuits/artifacts.
import { groth16 } from "snarkjs";

import { hashEncryptedNote } from "./encryption.ts";
import { isFieldElement } from "./field.ts";
import { type Note, computeCommitment } from "./note.ts";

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

/** A Groth16 proof in the format of the Solidity verifiers (`ShieldProof`). */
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

/** Returns the public inputs in the circuit's order, as snarkjs expects them. */
function shieldPublicSignals(inputs: ShieldPublicInputs): string[] {
  return [
    inputs.commitment,
    inputs.amount,
    inputs.encryptedNoteHash,
    inputs.depositor,
  ].map(String);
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
  if (!/^0x[0-9a-fA-F]{40}$/.test(depositor)) {
    throw new RangeError(`invalid depositor address: ${depositor}`);
  }
  const publicInputs: ShieldPublicInputs = {
    commitment: computeCommitment(note),
    amount: note.amount,
    encryptedNoteHash: hashEncryptedNote(encryptedNote),
    depositor: BigInt(depositor),
  };
  const input = { ...publicInputs, pk: note.pk, nonce: note.nonce };
  const { proof } = await groth16.fullProve(
    Object.fromEntries(
      Object.entries(input).map(([name, value]) => [name, String(value)]),
    ),
    artifacts.wasm,
    artifacts.zkey,
  );
  return { proof, publicInputs };
}

/**
 * Returns whether `proof` is a valid shield proof for `publicInputs`, as the
 * verifier contract does: public inputs that are not field elements and
 * malformed proofs are rejected. The other checks of ShieldedPool.shield (for
 * example, a non-zero amount) are not repeated.
 */
export async function verifyShieldProof(
  verificationKey: VerificationKey,
  { proof, publicInputs }: ShieldProof,
): Promise<boolean> {
  const values = Object.values(publicInputs) as bigint[];
  if (!values.every(isFieldElement)) {
    return false;
  }
  try {
    return await groth16.verify(
      verificationKey,
      shieldPublicSignals(publicInputs),
      proof,
    );
  } catch {
    return false;
  }
}
