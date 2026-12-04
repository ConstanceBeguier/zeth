// Types of the part of snarkjs used by proof.ts (snarkjs ships no types)
declare module "snarkjs" {
  interface SnarkjsProof {
    pi_a: string[];
    pi_b: string[][];
    pi_c: string[];
    protocol: string;
    curve: string;
  }

  export const groth16: {
    /** Computes the witness of `input`, then a Groth16 proof. */
    fullProve(
      input: Record<string, string | string[]>,
      wasm: string | Uint8Array,
      zkey: string | Uint8Array,
    ): Promise<{ proof: SnarkjsProof; publicSignals: string[] }>;
    verify(
      verificationKey: object,
      publicSignals: string[],
      proof: SnarkjsProof,
    ): Promise<boolean>;
  };
}
