import { useQuery } from "@tanstack/react-query";
import { computeNullifier, decryptNote, deriveRecipientKeys } from "@zeth/sdk";
import { useEffect } from "react";
import { hexToBytes } from "viem";
import { useBlockNumber, usePublicClient } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress, poolDeployBlock } from "@/config/contracts";

// Unspent notes of `sk`: the NoteCreated events it can decrypt, whose nullifier
// is not revealed. Refreshed at each new block
export function useNotes(sk: bigint) {
  const client = usePublicClient({ chainId });
  const notes = useQuery({
    queryKey: ["notes", sk.toString()],
    enabled: client !== undefined,
    // The key is in the query key: do not cache it once unused
    gcTime: 0,
    queryFn: async () => {
      if (!client) return { notes: [], block: 0n };
      // Both reads stop at the same block, so that they agree
      const block = await client.getBlockNumber({ cacheTime: 0 });
      const events = {
        address: poolAddress,
        abi: poolAbi,
        fromBlock: poolDeployBlock,
        toBlock: block,
        strict: true,
      } as const;
      const [created, revealed] = await Promise.all([
        client.getContractEvents({ ...events, eventName: "NoteCreated" }),
        client.getContractEvents({ ...events, eventName: "NullifierRevealed" }),
      ]);
      const spent = new Set(revealed.map((event) => event.args.nullifier));
      const keys = deriveRecipientKeys(sk);

      const notes = created.flatMap(({ args }) => {
        const { commitment, leafIndex, encryptedNote } = args;
        const note = decryptNote(hexToBytes(encryptedNote), commitment, keys);
        if (!note) return [];
        const nullifier = computeNullifier(commitment, sk);
        if (spent.has(nullifier)) return [];
        return [{ ...note, commitment, leafIndex, nullifier }];
      });
      return { notes, block };
    },
  });

  // Scans again once the last scan is done and a block is newer, so that a
  // scan is never cancelled and no block is missed
  const { data: blockNumber } = useBlockNumber({ chainId, watch: true });
  const { data, error, isFetching, refetch } = notes;
  useEffect(() => {
    const behind =
      blockNumber !== undefined && (data?.block ?? -1n) < blockNumber;
    if (behind && !isFetching) void refetch();
  }, [blockNumber, data, isFetching, refetch]);
  return { notes: data?.notes, error };
}
