"use client";

import { useMutation } from "@tanstack/react-query";
import {
  MAX_AMOUNT,
  createNote,
  deriveAddress,
  encryptNote,
  proveShield,
  toSolidityProof,
} from "@zeth/sdk";
import { useState, type FormEvent } from "react";
import { erc20Abi, toHex, type Address, type Hash } from "viem";
import { useConfig, useConnection } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";

import { RequireChain } from "@/components/require-chain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";
import { useZethAccount } from "@/context/zeth-account";
import { usePoolToken, usePoolTokenDecimals } from "@/hooks/use-pool-token";
import { parseAmount } from "@/lib/amount";

// Copied from circuits/artifacts by `npm run dev` and `npm run build`
const artifacts = {
  wasm: "/circuits/shield.wasm",
  zkey: "/circuits/shield.zkey",
};

type ShieldInput = {
  sk: bigint;
  value: bigint;
  token: Address;
  wallet: Address;
};

// Deposits tokens from the wallet into a new note of the Zeth account
export function ShieldForm() {
  const { account } = useZethAccount();
  const { address: wallet } = useConnection();
  const config = useConfig();
  const token = usePoolToken();
  const decimals = usePoolTokenDecimals();
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState("");
  const [shielded, setShielded] = useState("");

  const parsed =
    decimals.data === undefined
      ? undefined
      : parseAmount(amount, decimals.data);
  // A note holds at most MAX_AMOUNT
  const value = parsed && parsed <= MAX_AMOUNT ? parsed : undefined;

  const shield = useMutation({
    mutationFn: async ({ sk, value, token, wallet }: ShieldInput) => {
      const confirm = (hash: Hash) =>
        waitForTransactionReceipt(config, { chainId, hash });

      // Proves first: a failed proof costs no transaction
      setStep("Proving…");
      const address = deriveAddress(sk);
      const note = createNote(address.pk, value);
      const encryptedNote = encryptNote(note, address.encPk);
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
    if (!account || !value || !token.data || !wallet) return;
    setShielded(amount);
    shield.mutate({ sk: account.sk, value, token: token.data, wallet });
  }

  return (
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-2">
      <h2 className="text-xl font-semibold">Shield</h2>
      <Input
        inputMode="decimal"
        placeholder="Amount"
        aria-label="Amount to shield"
        value={amount}
        onChange={(event) => setAmount(event.target.value.trim())}
        aria-invalid={amount !== "" && value === undefined}
      />
      <RequireChain>
        <Button
          type="submit"
          disabled={!account || !value || !token.data || shield.isPending}
        >
          {shield.isPending ? step : "Shield"}
        </Button>
      </RequireChain>
      {!account && (
        <p className="text-sm text-muted-foreground">
          Unlock your Zeth account first.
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
