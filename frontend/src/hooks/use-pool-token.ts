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
