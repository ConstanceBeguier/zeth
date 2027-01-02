"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  MAX_AMOUNT,
  createNote,
  decodeAddress,
  encryptNote,
  proveShield,
  toSolidityProof,
  type Address as ZethAddress,
} from "@zeth/sdk";
import { useState, type FormEvent } from "react";
import { erc20Abi, formatUnits, toHex, type Address, type Hash } from "viem";
import { useConfig, useConnection } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";

import { RequireChain } from "@/components/require-chain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";
import { useZethAccount } from "@/context/zeth-account";
import {
  balancesKey,
  usePoolToken,
  usePoolTokenBalance,
  usePoolTokenDecimals,
} from "@/hooks/use-pool-token";
import { parseAmount } from "@/lib/amount";
import { orUndefined } from "@/lib/utils";

// Copied from circuits/artifacts by `npm run dev` and `npm run build`
const artifacts = {
  wasm: "/circuits/shield.wasm",
  zkey: "/circuits/shield.zkey",
};

type ShieldInput = {
  recipient: ZethAddress;
  value: bigint;
  token: Address;
  wallet: Address;
};

// Deposits tokens from the wallet into a new note for `recipient`, by default
// the Zeth account
export function ShieldForm() {
  const { account } = useZethAccount();
  const { address: wallet } = useConnection();
  const config = useConfig();
  const token = usePoolToken();
  const decimals = usePoolTokenDecimals();
  const balance = usePoolTokenBalance(wallet);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState("");
  const [shielded, setShielded] = useState("");

  const value =
    decimals.data === undefined
      ? undefined
      : parseAmount(amount, decimals.data, MAX_AMOUNT);
  const insufficient =
    value !== undefined && balance.data !== undefined && value > balance.data;
  const maxAmount =
    decimals.data !== undefined &&
    (parseAmount(amount, decimals.data) ?? 0n) > MAX_AMOUNT
      ? formatUnits(MAX_AMOUNT, decimals.data)
      : undefined;
  const recipient = orUndefined(() =>
    decodeAddress(to || (account?.address ?? "")),
  );

  const queryClient = useQueryClient();
  const shield = useMutation({
    // Reads the new balances now; the note appears once its block is scanned
    onSuccess: () => {
      setTo("");
      setAmount("");
      void queryClient.invalidateQueries({ queryKey: balancesKey });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
    mutationFn: async ({ recipient, value, token, wallet }: ShieldInput) => {
      const confirm = (hash: Hash) =>
        waitForTransactionReceipt(config, { chainId, hash });

      // Proves first: a failed proof costs no transaction
      setStep("Proving…");
      const note = createNote(recipient.pk, value);
      const encryptedNote = encryptNote(note, recipient.encPk);
      const { proof, publicInputs } = await proveShield(
        note,
        encryptedNote,
        wallet,
        artifacts,
      );

      setStep("Approving the tokens…");
      await confirm(
        await writeContract(config, {
          chainId,
          account: wallet,
          address: token,
          abi: erc20Abi,
          functionName: "approve",
          args: [poolAddress, value],
        }),
      );

      setStep("Shielding…");
      await confirm(
        await writeContract(config, {
          chainId,
          account: wallet,
          address: poolAddress,
          abi: poolAbi,
          functionName: "shield",
          args: [
            publicInputs.commitment,
            publicInputs.amount,
            toHex(encryptedNote),
            toSolidityProof(proof),
          ],
        }),
      );
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!recipient || !value || !token.data || !wallet) return;
    setShielded(amount);
    shield.mutate({ recipient, value, token: token.data, wallet });
  }

  return (
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-2">
      <h2 className="text-xl font-semibold">Shield</h2>
      <Input
        placeholder={account ? "Recipient (default: you)" : "Recipient zeth_…"}
        aria-label="Recipient Zeth address"
        value={to}
        onChange={(event) => setTo(event.target.value.trim())}
        aria-invalid={to !== "" && recipient === undefined}
      />
      <Input
        inputMode="decimal"
        placeholder="Amount"
        aria-label="Amount to shield"
        value={amount}
        onChange={(event) => setAmount(event.target.value.trim())}
        aria-invalid={amount !== "" && value === undefined}
      />
      {maxAmount && (
        <p className="text-sm text-destructive">
          At most {maxAmount} tokens per note.
        </p>
      )}
      {insufficient && (
        <p className="text-sm text-destructive">Insufficient balance.</p>
      )}
      <RequireChain>
        <Button
          type="submit"
          disabled={
            !recipient ||
            !value ||
            balance.data === undefined ||
            insufficient ||
            !token.data ||
            shield.isPending
          }
        >
          {shield.isPending ? step : "Shield"}
        </Button>
      </RequireChain>
      {!account && !to && (
        <p className="text-sm text-muted-foreground">
          Enter a recipient, or unlock your Zeth account to shield to yourself.
        </p>
      )}
      {shield.isSuccess && (
        <p className="text-sm text-muted-foreground">
          Shielded {shielded} tokens.
        </p>
      )}
      {shield.error && (
        <p className="text-sm text-destructive">{shield.error.message}</p>
      )}
    </form>
  );
}
