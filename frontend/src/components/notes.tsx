"use client";

import { formatUnits } from "viem";

import { useNotes } from "@/hooks/use-notes";
import { usePoolTokenDecimals } from "@/hooks/use-pool-token";

// Unspent notes of a Zeth account, with what is needed to spend them
export function Notes({
  account,
}: {
  account: { sk: bigint; address: string };
}) {
  const { data: scan, error } = useNotes(account);
  const decimals = usePoolTokenDecimals();

  // Once the scan has caught up, the notes stay shown, even while catching up
  // again or after a failed refresh
  const synced = scan !== undefined && scan.synced;
  const failure = synced ? decimals.error : (error ?? decimals.error);
  if (failure) {
    return <p className="text-sm text-destructive">{failure.message}</p>;
  }
  if (!synced || decimals.data === undefined) {
    const progress = scan ? ` (block ${scan.block} of ${scan.head})` : "";
    return (
      <p className="text-sm text-muted-foreground">Scanning notes…{progress}</p>
    );
  }
  const { notes } = scan;
  const format = (amount: bigint) => formatUnits(amount, decimals.data);
  const total = notes.reduce((sum, note) => sum + note.amount, 0n);

  return (
    <>
      <p>Private balance: {format(total)}</p>
      {notes.map((note) => (
        <dl
          key={note.commitment.toString()}
          className="grid grid-cols-[auto_1fr] gap-x-3 rounded-md bg-muted p-2 text-xs"
        >
          <dt>Amount</dt>
          <dd>{format(note.amount)}</dd>
          <dt>Leaf index</dt>
          <dd>{note.leafIndex.toString()}</dd>
          <dt>Nonce</dt>
          <dd className="break-all">{note.nonce.toString()}</dd>
          <dt>Commitment</dt>
          <dd className="break-all">{note.commitment.toString()}</dd>
          <dt>Nullifier</dt>
          <dd className="break-all">{note.nullifier.toString()}</dd>
        </dl>
      ))}
    </>
  );
}
