import { computeNullifier, decryptNote, deriveRecipientKeys } from "@zeth/sdk";
import { hexToBytes } from "viem";
import { usePublicClient } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress, poolDeployBlock } from "@/config/contracts";
import { useBlockQuery } from "@/hooks/use-block-query";

// Unspent notes of `sk`: the NoteCreated events it can decrypt, whose nullifier
// is not revealed
export function useNotes(sk: bigint) {
  const client = usePublicClient({ chainId });
  return useBlockQuery(
    ["notes", sk.toString()],
    client !== undefined,
    async (block) => {
      if (!client) return [];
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

      return created.flatMap(({ args }) => {
        const { commitment, leafIndex, encryptedNote } = args;
        const note = decryptNote(hexToBytes(encryptedNote), commitment, keys);
        if (!note) return [];
        const nullifier = computeNullifier(commitment, sk);
        if (spent.has(nullifier)) return [];
        return [{ ...note, commitment, leafIndex, nullifier }];
      });
    },
  );
}
