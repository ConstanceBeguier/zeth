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
import type { OwnedNote } from "@/hooks/use-notes";
import { parseAmount } from "@/lib/amount";
import { orUndefined } from "@/lib/utils";

// Copied from circuits/artifacts by `npm run dev` and `npm run build`
const artifacts = {
  wasm: "/circuits/private_transfer.wasm",
  zkey: "/circuits/private_transfer.zkey",
};

type Output = { recipient: ZethAddress; value: bigint };

// Spends the two selected notes into two new notes: the amount entered for the
// first recipient, and the rest for the second one (by default the account)
export function TransferForm({
  account,
  inputs,
  commitments,
  decimals,
  onSent,
}: {
  account: { sk: bigint; address: string };
  inputs: OwnedNote[];
  commitments: bigint[];
  decimals: number;
  onSent: () => void;
}) {
  const { address: wallet } = useConnection();
  const config = useConfig();
  const [to1, setTo1] = useState("");
  const [to2, setTo2] = useState("");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState("");

  const recipient1 = orUndefined(() => decodeAddress(to1));
  const recipient2 = orUndefined(() => decodeAddress(to2 || account.address));
  const total = inputs.reduce((sum, note) => sum + note.amount, 0n);
  const value1 = parseAmount(amount, decimals, MAX_AMOUNT);
  const value2 =
    value1 !== undefined && value1 <= total ? total - value1 : undefined;
  const ready =
    inputs.length === 2 &&
    recipient1 !== undefined &&
    recipient2 !== undefined &&
    value2 !== undefined &&
    value2 <= MAX_AMOUNT;

  const queryClient = useQueryClient();
  const transfer = useMutation({
    // The spent notes disappear once their block is scanned
    onSuccess: () => {
      setTo1("");
      setTo2("");
      setAmount("");
      onSent();
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
    mutationFn: async ({
      outputs,
      wallet,
    }: {
      outputs: [Output, Output];
      wallet: Address;
    }) => {
      setStep("Proving…");
      const [in1, in2] = inputs;
      const tree = new MerkleTree(commitments);
      const proofOf = (note: OwnedNote) =>
        tree.generateProof(Number(note.leafIndex));
      const [out1, out2] = outputs.map(({ recipient, value }) => {
        const note = createNote(recipient.pk, value);
        return { note, encrypted: encryptNote(note, recipient.encPk) };
      });
      const { proof, publicInputs } = await provePrivateTransfer(
        account.sk,
        [in1, in2],
        [proofOf(in1), proofOf(in2)],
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

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || value1 === undefined || !wallet) return;
    transfer.mutate({
      outputs: [
        { recipient: recipient1, value: value1 },
        { recipient: recipient2, value: value2 },
      ],
      wallet,
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <h3 className="font-medium">Private transfer</h3>
      <p className="text-sm text-muted-foreground">
        {inputs.length === 2
          ? `Spends the 2 selected notes: ${formatUnits(total, decimals)} tokens.`
          : "Select 2 notes to spend."}
      </p>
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
      {value2 !== undefined && (
        <p className="text-sm text-muted-foreground">
          Rest: {formatUnits(value2, decimals)} tokens.
        </p>
      )}
      {value2 !== undefined && value2 > MAX_AMOUNT && (
        <p className="text-sm text-destructive">
          At most {formatUnits(MAX_AMOUNT, decimals)} tokens per note.
        </p>
      )}
      <RequireChain>
        <Button type="submit" disabled={!ready || transfer.isPending}>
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
