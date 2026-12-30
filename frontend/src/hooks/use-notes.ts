import { useQuery } from "@tanstack/react-query";
import { computeNullifier, decryptNote, deriveRecipientKeys } from "@zeth/sdk";
import { hexToBytes } from "viem";
import { useBlockNumber, usePublicClient } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";

// Unspent notes of `sk`: the NoteCreated events it can decrypt, whose nullifier
// is not revealed. Refreshed at each new block
export function useNotes(sk: bigint | undefined) {
  const client = usePublicClient({ chainId });
  const { data: blockNumber } = useBlockNumber({ chainId, watch: true });

  return useQuery({
    queryKey: ["notes", sk?.toString(), blockNumber?.toString()],
    enabled: client !== undefined && sk !== undefined,
    // The key is in the query key: do not cache it once unused
    gcTime: 0,
    queryFn: async () => {
      if (!client || sk === undefined) return [];
      const events = {
        address: poolAddress,
        abi: poolAbi,
        fromBlock: 0n,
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
}
