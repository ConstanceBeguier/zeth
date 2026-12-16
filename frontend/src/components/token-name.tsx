"use client";

import { erc20Abi } from "viem";
import { useReadContract } from "wagmi";

import { chainId, poolAbi, poolAddress } from "@/config/contracts";

// Name and symbol of the pool's token: reads ShieldedPool.TOKEN(), then the
// token's ERC-20 metadata, on the deployment's chain (even without a wallet)
export function TokenName() {
  const token = useReadContract({
    chainId,
    address: poolAddress,
    abi: poolAbi,
    functionName: "TOKEN",
  });
  const name = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "name",
    query: { enabled: token.data !== undefined },
  });
  const symbol = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "symbol",
    query: { enabled: token.data !== undefined },
  });

  if (token.error || name.error || symbol.error) {
    return <p className="text-destructive">Cannot read the pool&apos;s token</p>;
  }
  if (name.data === undefined || symbol.data === undefined) {
    return <p className="text-muted-foreground">Loading token…</p>;
  }
  return (
    <p>
      Token: {name.data} ({symbol.data})
    </p>
  );
}
