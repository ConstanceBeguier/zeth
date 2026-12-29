import { erc20Abi } from "viem";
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
