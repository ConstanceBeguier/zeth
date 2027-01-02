"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { isAddress } from "viem";
import { useWaitForTransactionReceipt, useWriteContract } from "wagmi";

import { RequireChain } from "@/components/require-chain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { chainId } from "@/config";
import { mintableTokenAbi } from "@/config/contracts";
import {
  balancesKey,
  usePoolToken,
  usePoolTokenDecimals,
} from "@/hooks/use-pool-token";
import { parseAmount } from "@/lib/amount";

// Mints test tokens (MockERC20) to any address, from the connected wallet
export function MintForm() {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  // Values of the last mint sent, shown once it is mined
  const [sent, setSent] = useState<{ to: string; amount: string }>();

  const token = usePoolToken();
  const decimals = usePoolTokenDecimals();
  const mint = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ chainId, hash: mint.data });
  const queryClient = useQueryClient();
  // Reads the new balance now, without waiting for the next refresh
  useEffect(() => {
    if (receipt.isSuccess) {
      void queryClient.invalidateQueries({ queryKey: balancesKey });
    }
  }, [receipt.isSuccess, queryClient]);

  const value =
    decimals.data === undefined
      ? undefined
      : parseAmount(amount, decimals.data);
  const validTo = isAddress(to);
  // Reading the token or its decimals can fail, e.g. when the pool address is
  // from an older deployment
  const error = token.error ?? decimals.error ?? mint.error ?? receipt.error;
  const pending =
    mint.isPending || (mint.data !== undefined && receipt.isPending);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (token.data === undefined || !validTo || value === undefined) return;
    setSent({ to, amount });
    mint.mutate({
      chainId,
      address: token.data,
      abi: mintableTokenAbi,
      functionName: "mint",
      args: [to, value],
    });
  }

  return (
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4">
      <h2 className="text-xl font-semibold">Mint test tokens</h2>
      <div className="flex flex-col gap-2">
        <Label htmlFor="mint-to">Address</Label>
        <Input
          id="mint-to"
          placeholder="0x…"
          value={to}
          onChange={(event) => setTo(event.target.value.trim())}
          aria-invalid={to !== "" && !validTo}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="mint-amount">Amount</Label>
        <Input
          id="mint-amount"
          inputMode="decimal"
          placeholder="100"
          value={amount}
          onChange={(event) => setAmount(event.target.value.trim())}
          aria-invalid={
            amount !== "" && decimals.data !== undefined && value === undefined
          }
        />
      </div>

      <RequireChain>
        <Button
          type="submit"
          disabled={!validTo || value === undefined || pending}
        >
          {pending ? "Minting…" : "Mint"}
        </Button>
      </RequireChain>

      {receipt.isSuccess && sent && (
        <p className="text-sm text-muted-foreground">
          Minted {sent.amount} tokens to {sent.to}.
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error.message}</p>}
    </form>
  );
}
