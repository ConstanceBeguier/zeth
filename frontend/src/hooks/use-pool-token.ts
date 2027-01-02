import { erc20Abi, type Address } from "viem";
import { useReadContract } from "wagmi";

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

// Matches the balanceOf reads, to refresh them after a transaction
export const balancesKey = ["readContract", { functionName: "balanceOf" }];

// Balance of `owner` in the pool's token, read again every 4 s
export function usePoolTokenBalance(owner: Address | undefined) {
  const token = usePoolToken();
  return useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: owner === undefined ? undefined : [owner],
    query: {
      enabled: token.data !== undefined && owner !== undefined,
      refetchInterval: 4000,
    },
  });
}
