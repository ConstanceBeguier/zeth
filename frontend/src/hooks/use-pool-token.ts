import { keepPreviousData } from "@tanstack/react-query";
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

// Balance of `owner` in the pool's token, read at each new block
export function usePoolTokenBalance(owner: Address | undefined) {
  const token = usePoolToken();
  const { data: blockNumber } = useBlockNumber({ chainId, watch: true });
  return useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: owner === undefined ? undefined : [owner],
    blockNumber,
    query: {
      enabled: token.data !== undefined && owner !== undefined,
      // Shows the previous balance while reading the new block
      placeholderData: keepPreviousData,
    },
  });
}
