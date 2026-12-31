import { useQuery } from "@tanstack/react-query";
import { computeNullifier, decryptNote, deriveRecipientKeys } from "@zeth/sdk";
import { hexToBytes } from "viem";
import { usePublicClient } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress, poolDeployBlock } from "@/config/contracts";

// Unspent notes of a Zeth account: the NoteCreated events its key decrypts,
// whose nullifier is not revealed. Read again every 4 s
export function useNotes({ sk, address }: { sk: bigint; address: string }) {
  const client = usePublicClient({ chainId });
  return useQuery({
    // The address, not the secret key, identifies the query
    queryKey: ["notes", address],
    enabled: client !== undefined,
    refetchInterval: 4000,
    // Not kept once the account is logged out
    gcTime: 0,
    queryFn: async () => {
      if (!client) return [];
      // Both reads stop at the same block, so that they agree
      const events = {
        address: poolAddress,
        abi: poolAbi,
        fromBlock: poolDeployBlock,
        toBlock: await client.getBlockNumber({ cacheTime: 0 }),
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
