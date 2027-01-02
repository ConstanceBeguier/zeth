"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  MAX_AMOUNT,
  MerkleTree,
  createNote,
  decodeAddress,
  encryptNote,
  provePrivateTransfer,
  toSolidityProof,
  type Address as ZethAddress,
} from "@zeth/sdk";
import { useState, type FormEvent } from "react";
import { formatUnits, toHex, type Address } from "viem";
import { useConfig, useConnection } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";

import { RequireChain } from "@/components/require-chain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";
import { useZethAccount } from "@/context/zeth-account";
import { useNotes, type OwnedNote } from "@/hooks/use-notes";
import { usePoolTokenDecimals } from "@/hooks/use-pool-token";
import { parseAmount } from "@/lib/amount";
import { orUndefined } from "@/lib/utils";

// Copied from circuits/artifacts by `npm run dev` and `npm run build`
const artifacts = {
  wasm: "/circuits/private_transfer.wasm",
  zkey: "/circuits/private_transfer.zkey",
};

type Output = { recipient: ZethAddress; value: bigint };

type TransferInput = {
  inputs: [OwnedNote, OwnedNote];
  outputs: [Output, Output];
  wallet: Address;
};

export function TransferForm() {
  const { account } = useZethAccount();
  return (
    <section className="flex w-full max-w-sm flex-col gap-2">
      <h2 className="text-xl font-semibold">Private transfer</h2>
      {account ? (
        <Transfer account={account} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Unlock your Zeth account to spend its notes.
        </p>
      )}
    </section>
  );
}

// Spends 2 notes of the account into 2 new notes: the amount entered for the
// first recipient, and the rest for the second one (by default the account)
function Transfer({ account }: { account: { sk: bigint; address: string } }) {
  const { data: scan } = useNotes(account);
  const decimals = usePoolTokenDecimals();
  const { address: wallet } = useConnection();
  const config = useConfig();
  // Commitments of the selected notes, and of the notes spent here but not yet
  // scanned as spent
  const [selected, setSelected] = useState<bigint[]>([]);
  const [spent, setSpent] = useState<bigint[]>([]);
  const [to1, setTo1] = useState("");
  const [to2, setTo2] = useState("");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState("");

  const notes = (scan?.synced ? scan.notes : []).filter(
    (note) => !spent.includes(note.commitment),
  );
  const inputs = notes.filter((note) => selected.includes(note.commitment));
  const total = inputs.reduce((sum, note) => sum + note.amount, 0n);
  const recipient1 = orUndefined(() => decodeAddress(to1));
  const recipient2 = orUndefined(() => decodeAddress(to2 || account.address));
  const value1 =
    decimals.data === undefined
      ? undefined
      : parseAmount(amount, decimals.data, MAX_AMOUNT);
  const value2 =
    value1 !== undefined && value1 <= total ? total - value1 : undefined;

  const queryClient = useQueryClient();
  const transfer = useMutation({
    onSuccess: (_, { inputs }) => {
      setSpent((s) => [...s, ...inputs.map((note) => note.commitment)]);
      setSelected([]);
      setTo1("");
      setTo2("");
      setAmount("");
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
    mutationFn: async ({ inputs, outputs, wallet }: TransferInput) => {
      setStep("Proving…");
      const tree = new MerkleTree(scan?.commitments);
      const proofOf = (note: OwnedNote) =>
        tree.generateProof(Number(note.leafIndex));
      const [out1, out2] = outputs.map(({ recipient, value }) => {
        const note = createNote(recipient.pk, value);
        return { note, encrypted: encryptNote(note, recipient.encPk) };
      });
      const { proof, publicInputs } = await provePrivateTransfer(
        account.sk,
        inputs,
        [proofOf(inputs[0]), proofOf(inputs[1])],
        [out1.note, out2.note],
        [out1.encrypted, out2.encrypted],
        artifacts,
      );

      setStep("Sending…");
      const hash = await writeContract(config, {
        chainId,
        account: wallet,
        address: poolAddress,
        abi: poolAbi,
        functionName: "privateTransfer",
        args: [
          publicInputs.root,
          publicInputs.nullifiers,
          publicInputs.commitments,
          [toHex(out1.encrypted), toHex(out2.encrypted)],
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
  const toggle = (commitment: bigint) =>
    setSelected(
      selected.includes(commitment)
        ? selected.filter((c) => c !== commitment)
        : [...selected, commitment],
    );

  function submit(event: FormEvent) {
    event.preventDefault();
    const [in1, in2] = inputs;
    if (!in1 || !in2 || !recipient1 || !recipient2 || !wallet) return;
    if (value1 === undefined || value2 === undefined) return;
    transfer.mutate({
      inputs: [in1, in2],
      outputs: [
        { recipient: recipient1, value: value1 },
        { recipient: recipient2, value: value2 },
      ],
      wallet,
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">Select 2 notes to spend:</p>
      {notes.map((note) => {
        const checked = selected.includes(note.commitment);
        return (
          <label key={note.commitment} className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={checked}
              disabled={!checked && inputs.length === 2}
              onChange={() => toggle(note.commitment)}
            />
            {format(note.amount)} tokens (leaf {note.leafIndex.toString()})
          </label>
        );
      })}
      <Input
        placeholder="Recipient zeth_…"
        aria-label="First recipient Zeth address"
        value={to1}
        onChange={(event) => setTo1(event.target.value.trim())}
        aria-invalid={to1 !== "" && recipient1 === undefined}
      />
      <Input
        inputMode="decimal"
        placeholder="Amount"
        aria-label="Amount for the first recipient"
        value={amount}
        onChange={(event) => setAmount(event.target.value.trim())}
        aria-invalid={amount !== "" && value2 === undefined}
      />
      <Input
        placeholder="Rest to (default: you)"
        aria-label="Second recipient Zeth address"
        value={to2}
        onChange={(event) => setTo2(event.target.value.trim())}
        aria-invalid={to2 !== "" && recipient2 === undefined}
      />
      {inputs.length === 2 && value2 !== undefined && (
        <p className="text-sm text-muted-foreground">
          Rest: {format(value2)} tokens.
        </p>
      )}
      {value2 !== undefined && value2 > MAX_AMOUNT && (
        <p className="text-sm text-destructive">
          At most {format(MAX_AMOUNT)} tokens per note.
        </p>
      )}
      <RequireChain>
        <Button
          type="submit"
          disabled={
            inputs.length !== 2 ||
            !recipient1 ||
            !recipient2 ||
            value2 === undefined ||
            value2 > MAX_AMOUNT ||
            transfer.isPending
          }
        >
          {transfer.isPending ? step : "Transfer"}
        </Button>
      </RequireChain>
      {transfer.isSuccess && (
        <p className="text-sm text-muted-foreground">Transfer sent.</p>
      )}
      {transfer.error && (
        <p className="text-sm text-destructive">{transfer.error.message}</p>
      )}
    </form>
  );
}
