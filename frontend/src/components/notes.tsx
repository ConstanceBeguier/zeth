"use client";

import { formatUnits } from "viem";

import { useNotes } from "@/hooks/use-notes";
import { usePoolTokenDecimals } from "@/hooks/use-pool-token";

// Unspent notes of `sk`, with what is needed to spend them
export function Notes({ sk }: { sk: bigint }) {
  const notes = useNotes(sk);
  const decimals = usePoolTokenDecimals();

  if (notes.error) {
    return <p className="text-sm text-destructive">{notes.error.message}</p>;
  }
  if (!notes.data || decimals.data === undefined) {
    return <p className="text-sm text-muted-foreground">Scanning notes…</p>;
  }
  const format = (amount: bigint) => formatUnits(amount, decimals.data);
  const total = notes.data.reduce((sum, note) => sum + note.amount, 0n);

  return (
    <>
      <p>Private balance: {format(total)}</p>
      {notes.data.map((note) => (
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
