"use client";

import { useMutation } from "@tanstack/react-query";
import {
  createNote,
  deriveAddress,
  encryptNote,
  proveShield,
  toSolidityProof,
} from "@zeth/sdk";
import { useState, type FormEvent } from "react";
import { erc20Abi, toHex, type Address } from "viem";
import { useConfig, useConnection } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";

import { RequireChain } from "@/components/require-chain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chainId } from "@/config";
import { poolAbi, poolAddress } from "@/config/contracts";
import { useZethAccount } from "@/context/zeth-account";
import { parseAmount } from "@/lib/amount";
import { usePoolToken, usePoolTokenDecimals } from "@/hooks/use-pool-token";

// Served from public/circuits, copied from circuits/artifacts
const artifacts = {
  wasm: "/circuits/shield.wasm",
  zkey: "/circuits/shield.zkey",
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

  const value =
    decimals.data === undefined
      ? undefined
      : parseAmount(amount, decimals.data);

  const shield = useMutation({
    mutationFn: async ({ sk, value }: { sk: bigint; value: bigint }) => {
      const send = async (hash: Promise<`0x${string}`>) =>
        waitForTransactionReceipt(config, { chainId, hash: await hash });

      setStep("Approving the tokens…");
      await send(
        writeContract(config, {
          chainId,
          address: token.data as Address,
          abi: erc20Abi,
          functionName: "approve",
          args: [poolAddress, value],
        }),
      );

      setStep("Proving…");
      const address = deriveAddress(sk);
      const note = createNote(address.pk, value);
      const encryptedNote = encryptNote(note, address.encPk);
      const { proof, publicInputs } = await proveShield(
        note,
        encryptedNote,
        wallet as Address,
        artifacts,
      );

      setStep("Shielding…");
      await send(
        writeContract(config, {
          chainId,
          address: poolAddress,
          abi: poolAbi,
          functionName: "shield",
          args: [
            publicInputs.commitment,
            value,
            toHex(encryptedNote),
            toSolidityProof(proof),
          ],
        }),
      );
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (account && value) shield.mutate({ sk: account.sk, value });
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
        <p className="text-sm text-muted-foreground">Shielded.</p>
      )}
      {shield.error && (
        <p className="text-sm text-destructive">{shield.error.message}</p>
      )}
    </form>
  );
}
