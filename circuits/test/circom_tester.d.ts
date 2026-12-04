// Minimal typings for circom_tester, which ships none
declare module "circom_tester" {
  export interface WasmTester {
    calculateWitness(
      input: Record<string, unknown>,
      sanityCheck?: boolean,
    ): Promise<bigint[]>;
    checkConstraints(witness: bigint[]): Promise<void>;
    assertOut(
      witness: bigint[],
      expectedOutput: Record<string, unknown>,
    ): Promise<void>;
    witnessCalculator: { prime: bigint };
  }

  export interface CompileOptions {
    include?: string | string[];
    prime?: string;
    output?: string;
    recompile?: boolean;
  }

  const circomTester: {
    wasm(circuitPath: string, options?: CompileOptions): Promise<WasmTester>;
  };
  export default circomTester;
}
