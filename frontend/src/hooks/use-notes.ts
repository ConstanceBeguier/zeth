import { useQuery } from "@tanstack/react-query";
import {
  computeNullifier,
  decryptNote,
  deriveRecipientKeys,
  type Note,
} from "@zeth/sdk";
import { hexToBytes } from "viem";
import { useBlockNumber, usePublicClient } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";

export type UnspentNote = Note & {
  commitment: bigint;
  leafIndex: bigint;
  nullifier: bigint;
};

// Unspent notes of `account`: the NoteCreated events it can decrypt, whose
// nullifier is not revealed. Refreshed at each new block
export function useNotes(account: { sk: bigint; address: string } | null) {
  const client = usePublicClient({ chainId });
  const { data: blockNumber } = useBlockNumber({ chainId, watch: true });

  return useQuery({
    queryKey: ["notes", account?.address, blockNumber?.toString()],
    enabled: client !== undefined && account !== null,
    queryFn: async (): Promise<UnspentNote[]> => {
      if (!client || !account) return [];
      const events = { address: poolAddress, abi: poolAbi, fromBlock: 0n };
      const [created, revealed] = await Promise.all([
        client.getContractEvents({ ...events, eventName: "NoteCreated" }),
        client.getContractEvents({ ...events, eventName: "NullifierRevealed" }),
      ]);
      const spent = new Set(revealed.map((event) => event.args.nullifier));
      const keys = deriveRecipientKeys(account.sk);

      return created.flatMap(({ args }) => {
        const { commitment, leafIndex, encryptedNote } = args;
        if (commitment === undefined || leafIndex === undefined) return [];
        if (encryptedNote === undefined) return [];
        const note = decryptNote(hexToBytes(encryptedNote), commitment, keys);
        if (!note) return [];
        const nullifier = computeNullifier(commitment, account.sk);
        if (spent.has(nullifier)) return [];
        return [{ ...note, commitment, leafIndex, nullifier }];
      });
    },
  });
}
