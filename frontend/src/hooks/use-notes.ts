import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  computeNullifier,
  decryptNote,
  deriveRecipientKeys,
  type Note,
} from "@zeth/sdk";
import { hexToBytes } from "viem";
import { hardhat } from "viem/chains";
import { usePublicClient } from "wagmi";

import { chainId } from "@/config";
import { poolAbi, poolAddress, poolDeployBlock } from "@/config/contracts";

// Blocks per log query: public RPCs limit the range of eth_getLogs
const CHUNK = 1000n;

// Recent blocks are left for later: a reorg, or an RPC node behind the others,
// could change their logs, and a scanned block is never read again. The local
// node mines a block only per transaction, so it needs none
const CONFIRMATIONS = chainId === hardhat.id ? 0n : 5n;

export type OwnedNote = Note & {
  commitment: bigint;
  leafIndex: bigint;
  nullifier: bigint;
};

// Unspent notes up to `block`, the last block scanned, out of `head`, and every
// commitment of the tree, by leaf index, to prove a note is in it.
// `synced` stays true once the scan has caught up
type Scan = {
  block: bigint;
  head: bigint;
  notes: OwnedNote[];
  commitments: bigint[];
  synced: boolean;
};

// Unspent notes of a Zeth account: the NoteCreated events its key decrypts,
// whose nullifier is not revealed. Every 4 s, only the new blocks are read
export function useNotes({ sk, address }: { sk: bigint; address: string }) {
  const client = usePublicClient({ chainId });
  const queryClient = useQueryClient();
  // The address, not the secret key, identifies the query
  const queryKey = ["notes", address];

  return useQuery({
    queryKey,
    refetchInterval: 4000,
    // Not kept once the account is logged out
    gcTime: 0,
    queryFn: client
      ? async ({ signal }) => {
          const keys = deriveRecipientKeys(sk);
          const latest = await client.getBlockNumber({ cacheTime: 0 });
          const head = latest - CONFIRMATIONS;
          const start: Scan = {
            block: poolDeployBlock - 1n,
            head,
            notes: [],
            commitments: [],
            synced: false,
          };
          let cached = queryClient.getQueryData<Scan>(queryKey);
          if (cached && cached.block > head) {
            // An RPC node behind the others: waits for the next refresh
            if (chainId !== hardhat.id) return cached;
            // The local node restarted: starts over
            cached = undefined;
          }
          let scan = cached ?? start;

          while (scan.block < head) {
            const fromBlock = scan.block + 1n;
            const last = fromBlock + CHUNK - 1n;
            const toBlock = last < head ? last : head;
            const events = await client.getContractEvents({
              address: poolAddress,
              abi: poolAbi,
              fromBlock,
              toBlock,
              strict: true,
            });

            let notes = scan.notes;
            const commitments = [...scan.commitments];
            for (const { eventName, args } of events) {
              if (eventName === "NullifierRevealed") {
                notes = notes.filter((n) => n.nullifier !== args.nullifier);
                continue;
              }
              const { commitment, leafIndex, encryptedNote } = args;
              // A missing log, a reorg or a restarted node would give a wrong
              // tree: starts over at the next refresh
              if (leafIndex !== BigInt(commitments.length)) {
                queryClient.setQueryData(queryKey, start);
                throw new Error(`Unexpected leaf ${leafIndex}: scanning again`);
              }
              commitments.push(commitment);
              const bytes = hexToBytes(encryptedNote);
              const note = decryptNote(bytes, commitment, keys);
              if (!note) continue;
              const nullifier = computeNullifier(commitment, sk);
              notes = [...notes, { ...note, commitment, leafIndex, nullifier }];
            }
            scan = { ...scan, block: toBlock, head, notes, commitments };

            // Stops once logged out; otherwise shows the progress
            signal.throwIfAborted();
            queryClient.setQueryData(queryKey, scan);
          }
          return { ...scan, head, synced: true };
        }
      : skipToken,
  });
}
