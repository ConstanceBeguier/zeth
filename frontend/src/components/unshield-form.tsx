"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MerkleTree, proveUnshield, toSolidityProof } from "@zeth/sdk";
import { useState, type FormEvent } from "react";
import { formatUnits, isAddress, type Address } from "viem";
import { useConfig, useConnection } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";

import { RequireChain } from "@/components/require-chain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";
import { useZethAccount } from "@/context/zeth-account";
import { useNotes, type OwnedNote } from "@/hooks/use-notes";
import { balancesKey, usePoolTokenDecimals } from "@/hooks/use-pool-token";

// Copied from circuits/artifacts by `npm run dev` and `npm run build`
const artifacts = {
  wasm: "/circuits/unshield.wasm",
  zkey: "/circuits/unshield.zkey",
};

type UnshieldInput = { note: OwnedNote; receiver: Address; wallet: Address };

export function UnshieldForm() {
  const { account } = useZethAccount();
  return (
    <section className="flex w-full max-w-sm flex-col gap-2">
      <h2 className="text-xl font-semibold">Unshield</h2>
      {account ? (
        <Unshield account={account} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Unlock your Zeth account to spend its notes.
        </p>
      )}
    </section>
  );
}

// Withdraws the whole amount of a note to an Ethereum address, by default the
// connected wallet
function Unshield({ account }: { account: { sk: bigint; address: string } }) {
  const { data: scan } = useNotes(account);
  const decimals = usePoolTokenDecimals();
  const { address: wallet } = useConnection();
  const config = useConfig();
  // Commitment of the selected note, and those of the notes spent here but not
  // yet scanned as spent
  const [selected, setSelected] = useState<bigint>();
  const [spent, setSpent] = useState<bigint[]>([]);
  const [to, setTo] = useState("");
  const [step, setStep] = useState("");

  const notes = (scan?.synced ? scan.notes : []).filter(
    (note) => !spent.includes(note.commitment),
  );
  const note = notes.find((note) => note.commitment === selected);
  const receiver = to ? (isAddress(to) ? to : undefined) : wallet;

  const queryClient = useQueryClient();
  const unshield = useMutation({
    onSuccess: (_, { note }) => {
      setSpent((s) => [...s, note.commitment]);
      setSelected(undefined);
      setTo("");
      void queryClient.invalidateQueries({ queryKey: balancesKey });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
    mutationFn: async ({ note, receiver, wallet }: UnshieldInput) => {
      setStep("Proving…");
      const tree = new MerkleTree(scan?.commitments);
      const { proof, publicInputs } = await proveUnshield(
        note,
        account.sk,
        tree.generateProof(Number(note.leafIndex)),
        receiver,
        artifacts,
      );

      setStep("Unshielding…");
      const hash = await writeContract(config, {
        chainId,
        account: wallet,
        address: poolAddress,
        abi: poolAbi,
        functionName: "unshield",
        args: [
          publicInputs.root,
          publicInputs.nullifier,
          receiver,
          publicInputs.amount,
          toSolidityProof(proof),
        ],
      });
      await waitForTransactionReceipt(config, { chainId, hash });
    },
  });

  if (!scan?.synced || decimals.data === undefined) {
    return <p className="text-sm text-muted-foreground">Scanning notes…</p>;
  }
  const format = (value: bigint) => formatUnits(value, decimals.data);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!note || !receiver || !wallet) return;
    unshield.mutate({ note, receiver, wallet });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Select a note to withdraw:
      </p>
      {notes.map((note) => (
        <label key={note.commitment} className="flex gap-2 text-sm">
          <input
            type="radio"
            name="unshield-note"
            checked={note.commitment === selected}
            onChange={() => setSelected(note.commitment)}
          />
          {format(note.amount)} tokens (leaf {note.leafIndex.toString()})
        </label>
      ))}
      <Input
        placeholder="Receiver 0x… (default: your wallet)"
        aria-label="Receiver Ethereum address"
        value={to}
        onChange={(event) => setTo(event.target.value.trim())}
        aria-invalid={to !== "" && receiver === undefined}
      />
      <RequireChain>
        <Button
          type="submit"
          disabled={!note || !receiver || unshield.isPending}
        >
          {unshield.isPending ? step : "Unshield"}
        </Button>
      </RequireChain>
      {unshield.isSuccess && (
        <p className="text-sm text-muted-foreground">Unshield sent.</p>
      )}
      {unshield.error && (
        <p className="text-sm text-destructive">{unshield.error.message}</p>
      )}
    </form>
  );
}
