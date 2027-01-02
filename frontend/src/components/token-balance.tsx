"use client";

import { erc20Abi, formatUnits } from "viem";
import { useConnection, useReadContract } from "wagmi";

import { chainId } from "@/config";
import {
  usePoolToken,
  usePoolTokenBalance,
  usePoolTokenDecimals,
} from "@/hooks/use-pool-token";

// Balance of the connected wallet in the pool's token
export function TokenBalance() {
  const { address } = useConnection();
  const token = usePoolToken();
  const balance = usePoolTokenBalance(address);
  const decimals = usePoolTokenDecimals();
  const symbol = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "symbol",
    query: { enabled: token.data !== undefined },
  });

  if (address === undefined) return null;
  // A failed refresh keeps the last balance shown
  const balanceError = balance.data === undefined && balance.error;
  if (token.error || balanceError || decimals.error || symbol.error) {
    return <p className="text-destructive">Cannot read the balance</p>;
  }
  if (
    balance.data === undefined ||
    decimals.data === undefined ||
    symbol.data === undefined
  ) {
    return <p className="text-muted-foreground">Loading balance…</p>;
  }
  return (
    <p>
      Balance: {formatUnits(balance.data, decimals.data)} {symbol.data}
    </p>
  );
}
