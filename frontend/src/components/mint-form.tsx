"use client";

import { useState, type FormEvent } from "react";
import { erc20Abi, isAddress, parseUnits } from "viem";
import {
  useConnection,
  useReadContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { chainId } from "@/config";
import { mintableTokenAbi } from "@/config/contracts";
import { usePoolToken } from "@/hooks/use-pool-token";

// Returns `amount` in the token's smallest unit, or undefined unless it is a
// positive decimal number with at most `decimals` decimals
function parseAmount(amount: string, decimals: number): bigint | undefined {
  if (!/^\d+(\.\d+)?$/.test(amount)) return undefined;
  if ((amount.split(".")[1] ?? "").length > decimals) return undefined;
  const value = parseUnits(amount, decimals);
  return value > 0n ? value : undefined;
}

// Mints test tokens (MockERC20) to any address, from the connected wallet
export function MintForm() {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  // Values of the last mint sent, shown once it is mined
  const [sent, setSent] = useState<{ to: string; amount: string }>();

  const token = usePoolToken();
  const decimals = useReadContract({
    chainId,
    address: token.data,
    abi: erc20Abi,
    functionName: "decimals",
    query: { enabled: token.data !== undefined },
  });
  const connection = useConnection();
  const switchChain = useSwitchChain();
  const mint = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ chainId, hash: mint.data });

  const value =
    decimals.data === undefined
      ? undefined
      : parseAmount(amount, decimals.data);
  const validTo = isAddress(to);
  const onChain = connection.chainId === chainId;
  // Reading the token or its decimals can fail, e.g. when the pool address is
  // from an older deployment
  const error =
    token.error ??
    decimals.error ??
    mint.error ??
    receipt.error ??
    switchChain.error;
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

      {!connection.isConnected ? (
        <p className="text-sm text-muted-foreground">
          Connect a wallet to mint.
        </p>
      ) : !onChain ? (
        <Button
          type="button"
          onClick={() => switchChain.mutate({ chainId })}
          disabled={switchChain.isPending}
        >
          Switch network
        </Button>
      ) : (
        <Button
          type="submit"
          disabled={!validTo || value === undefined || pending}
        >
          {pending ? "Minting…" : "Mint"}
        </Button>
      )}

      {receipt.isSuccess && sent && (
        <p className="text-sm text-muted-foreground">
          Minted {sent.amount} tokens to {sent.to}.
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error.message}</p>}
    </form>
  );
}
