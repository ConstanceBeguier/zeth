"use client";

import { decodeSecretKey } from "@zeth/sdk";
import { useState } from "react";
import { formatUnits } from "viem";

import { Input } from "@/components/ui/input";
import { useZethAccount } from "@/context/zeth-account";
import { useNotes } from "@/hooks/use-notes";
import { usePoolTokenDecimals } from "@/hooks/use-pool-token";

function tryDecodeSecretKey(text: string): bigint | undefined {
  try {
    return decodeSecretKey(text);
  } catch {
    return undefined;
  }
}

// Unspent notes of a secret key, by default the Zeth account's, with what is
// needed to spend them
export function Notes() {
  const { account } = useZethAccount();
  const [text, setText] = useState("");
  const sk = text ? tryDecodeSecretKey(text) : account?.sk;
  const notes = useNotes(sk);
  const decimals = usePoolTokenDecimals();
  const format = (amount: bigint) =>
    decimals.data === undefined ? "…" : formatUnits(amount, decimals.data);
  const total = notes.data?.reduce((sum, note) => sum + note.amount, 0n);

  return (
    <section className="flex w-full max-w-sm flex-col gap-3">
      <h2 className="text-xl font-semibold">Notes</h2>
      <Input
        type="password"
        autoComplete="off"
        placeholder={
          account ? "Secret key (default: your account)" : "zethsk_…"
        }
        aria-label="Secret key"
        value={text}
        onChange={(event) => setText(event.target.value.trim())}
        aria-invalid={text !== "" && sk === undefined}
      />
      {sk === undefined ? (
        <p className="text-sm text-muted-foreground">
          Enter a secret key, or unlock your Zeth account.
        </p>
      ) : notes.error ? (
        <p className="text-sm text-destructive">{notes.error.message}</p>
      ) : !notes.data || total === undefined ? (
        <p className="text-sm text-muted-foreground">Scanning notes…</p>
      ) : (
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
      )}
    </section>
  );
}
