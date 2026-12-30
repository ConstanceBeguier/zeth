import { useEffect } from "react";
import { erc20Abi, type Address } from "viem";
import { useBlockNumber, useReadContract } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";

// Address of the pool's token, ShieldedPool.TOKEN(), read on the deployment's
// chain (even without a wallet)
export function usePoolToken() {
  return useReadContract({
    chainId,
    address: poolAddress,
    abi: poolAbi,
    functionName: "TOKEN",
  });
}

export function usePoolTokenDecimals() {
  const token = usePoolToken();
  return useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "decimals",
    query: { enabled: token.data !== undefined },
  });
}

// Balance of `owner` in the pool's token, refreshed at each new block
export function usePoolTokenBalance(owner: Address | undefined) {
  const token = usePoolToken();
  const enabled = token.data !== undefined && owner !== undefined;
  const balance = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: owner === undefined ? undefined : [owner],
    query: { enabled },
  });
  const { data: blockNumber } = useBlockNumber({ chainId, watch: true });
  const { refetch } = balance;
  useEffect(() => {
    if (enabled) void refetch({ cancelRefetch: false });
  }, [blockNumber, enabled, refetch]);
  return balance;
}
