export { cn } from "cn";

// Returns `f()`, or undefined if it throws
export function orUndefined<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}
