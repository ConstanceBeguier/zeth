import { erc20Abi, type Address } from "viem";
import { usePublicClient, useReadContract } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";
import { useBlockQuery } from "@/hooks/use-block-query";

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

// Balance of `owner` in the pool's token, read again at each new block
export function usePoolTokenBalance(owner: Address | undefined) {
  const token = usePoolToken();
  const client = usePublicClient({ chainId });
  return useBlockQuery(
    ["balance", token.data ?? "", owner ?? ""],
    client !== undefined && token.data !== undefined && owner !== undefined,
    // Reads at "latest": a node behind the watched block would fail to read it
    async () =>
      client && token.data && owner
        ? client.readContract({
            address: token.data,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [owner],
          })
        : 0n,
  );
}
