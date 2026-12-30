import { useQuery } from "@tanstack/react-query";
import { useBlockNumber } from "wagmi";

import { chainId } from "@/config";

// Reads `read(block)` at each new block. `key` identifies what is read: while
// only the block changes, the previous data is shown, and errors are hidden
export function useBlockQuery<T>(
  key: string[],
  enabled: boolean,
  read: (block: bigint) => Promise<T>,
) {
  const { data: block } = useBlockNumber({ chainId, watch: true });
  const query = useQuery({
    queryKey: [...key, block?.toString()],
    enabled: enabled && block !== undefined,
    // Keys may hold secrets: do not cache them once unused
    gcTime: 0,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey.slice(0, -1).join() === key.join()
        ? previous
        : undefined,
    queryFn: () => read(block ?? 0n),
  });
  return {
    data: query.data,
    error: query.data === undefined ? query.error : null,
  };
}
