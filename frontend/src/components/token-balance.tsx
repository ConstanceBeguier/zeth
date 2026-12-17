"use client";

import { useEffect } from "react";
import { erc20Abi, formatUnits } from "viem";
import { useBlockNumber, useConnection, useReadContract } from "wagmi";

import { chainId } from "@/config/contracts";
import { usePoolToken } from "@/hooks/use-pool-token";

// Balance of the connected wallet in the pool's token, refreshed at each new
// block of the deployment's chain
export function TokenBalance() {
  const { address } = useConnection();
  const token = usePoolToken();
  const enabled = token.data !== undefined && address !== undefined;

  const balance = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address === undefined ? undefined : [address],
    query: { enabled },
  });
  const decimals = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "decimals",
    query: { enabled },
  });
  const symbol = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "symbol",
    query: { enabled },
  });

  const { data: blockNumber } = useBlockNumber({ chainId, watch: true });
  const { refetch } = balance;
  useEffect(() => {
    if (enabled) void refetch();
  }, [blockNumber, enabled, refetch]);

  if (address === undefined) return null;
  if (token.error || balance.error || decimals.error || symbol.error) {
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
