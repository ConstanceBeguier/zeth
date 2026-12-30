import { parseUnits } from "viem";

// Returns `amount` in the token's smallest unit, or undefined unless it is a
// positive decimal number with at most `decimals` decimals, and at most `max`
export function parseAmount(
  amount: string,
  decimals: number,
  max?: bigint,
): bigint | undefined {
  if (!/^\d+(\.\d+)?$/.test(amount)) return undefined;
  if ((amount.split(".")[1] ?? "").length > decimals) return undefined;
  const value = parseUnits(amount, decimals);
  if (value === 0n || (max !== undefined && value > max)) return undefined;
  return value;
}
