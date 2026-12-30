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
      if (!client) return [];
      // Both reads stop at the same block, so that they agree
      const events = {
        address: poolAddress,
        abi: poolAbi,
        fromBlock: poolDeployBlock,
        toBlock: await client.getBlockNumber(),
        strict: true,
      } as const;
      const [created, revealed] = await Promise.all([
        client.getContractEvents({ ...events, eventName: "NoteCreated" }),
        client.getContractEvents({ ...events, eventName: "NullifierRevealed" }),
      ]);
      const spent = new Set(revealed.map((event) => event.args.nullifier));
      const keys = deriveRecipientKeys(sk);

      return created.flatMap(({ args }) => {
        const { commitment, leafIndex, encryptedNote } = args;
        const note = decryptNote(hexToBytes(encryptedNote), commitment, keys);
        if (!note) return [];
        const nullifier = computeNullifier(commitment, sk);
        if (spent.has(nullifier)) return [];
        return [{ ...note, commitment, leafIndex, nullifier }];
      });
    },
  });

  const { data: blockNumber } = useBlockNumber({ chainId, watch: true });
  const { refetch } = notes;
  useEffect(() => {
    // Lets a scan that takes longer than a block finish
    if (client) void refetch({ cancelRefetch: false });
  }, [blockNumber, client, refetch]);
  return notes;
}
