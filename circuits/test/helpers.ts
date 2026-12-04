import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import circomTester, { type WasmTester } from "circom_tester";

const require = createRequire(import.meta.url);
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));

// node_modules holding circomlib (at the repository root with npm workspaces)
export const NODE_MODULES = path.resolve(
  path.dirname(require.resolve("circomlib/package.json")),
  "..",
);

/** Compiles a circuit (path relative to test/) with circom, which must be in the PATH. */
export function loadCircuit(file: string): Promise<WasmTester> {
  return circomTester.wasm(path.join(TEST_DIR, file), {
    // zk-kit's templates include circomlib files by name only
    include: [NODE_MODULES, path.join(NODE_MODULES, "circomlib/circuits")],
    prime: "bn128",
  });
}
