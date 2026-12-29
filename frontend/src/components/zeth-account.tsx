"use client";

import { decodeSecretKey, encodeSecretKey, generateSecretKey } from "@zeth/sdk";
import { useState, type FormEvent } from "react";
import { useConnection, useSwitchChain } from "wagmi";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { chainId } from "@/config";
import { useZethAccount } from "@/context/zeth-account";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Unlocks the Zeth account, either with a signature of the connected wallet
// or with a dedicated key, and shows its Zeth address
export function ZethAccount() {
  const { account, lock } = useZethAccount();

  if (account !== null) {
    return (
      <section className="flex w-full max-w-sm flex-col gap-3">
        <h2 className="text-xl font-semibold">Zeth account</h2>
        <p className="text-sm text-muted-foreground">
          Unlocked with{" "}
          {account.source === "wallet" ? "your wallet" : "your dedicated key"}.
          Give this address to receive private notes:
        </p>
        <code className="rounded-md bg-muted p-2 text-xs break-all">
          {account.address}
        </code>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => void navigator.clipboard.writeText(account.address)}
          >
            Copy address
          </Button>
          <Button variant="ghost" onClick={lock}>
            Lock
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="flex w-full max-w-sm flex-col gap-6">
      <h2 className="text-xl font-semibold">Zeth account</h2>
      <UnlockWithWallet />
      <UnlockWithKey />
    </section>
  );
}

function UnlockWithWallet() {
  const { unlockWithWallet } = useZethAccount();
  const connection = useConnection();
  const switchChain = useSwitchChain();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  async function unlock() {
    setPending(true);
    setError(undefined);
    try {
      await unlockWithWallet();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-medium">With my wallet</h3>
      <p className="text-sm text-muted-foreground">
        Your key is derived from a signature: nothing to save. Your wallet asks
        you to sign twice, to check that it always gives the same key. Only sign
        this message in the Zeth app: whoever gets the signature can spend your
        notes.
      </p>
      {!connection.isConnected ? (
        <p className="text-sm text-muted-foreground">Connect a wallet first.</p>
      ) : connection.chainId !== chainId ? (
        <Button
          onClick={() => switchChain.mutate({ chainId })}
          disabled={switchChain.isPending}
        >
          Switch network
        </Button>
      ) : (
        <Button onClick={() => void unlock()} disabled={pending}>
          {pending ? "Waiting for signatures…" : "Sign with my wallet"}
        </Button>
      )}
      {(error ?? switchChain.error?.message) && (
        <p className="text-sm text-destructive">
          {error ?? switchChain.error?.message}
        </p>
      )}
    </div>
  );
}

function UnlockWithKey() {
  const { unlockWithKey } = useZethAccount();
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  // New key shown to the user, used once they confirm they saved it
  const [created, setCreated] = useState<bigint>();

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      unlockWithKey(decodeSecretKey(text));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (created !== undefined) {
    const encoded = encodeSecretKey(created);
    return (
      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Save your new key</h3>
        <p className="text-sm text-destructive">
          It is not stored: you need it at each visit, and if you lose it you
          lose your notes. Whoever reads it can spend them.
        </p>
        <code className="rounded-md bg-muted p-2 text-xs break-all">
          {encoded}
        </code>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => void navigator.clipboard.writeText(encoded)}
          >
            Copy key
          </Button>
          <Button onClick={() => unlockWithKey(created)}>
            I saved it, continue
          </Button>
        </div>
        <Button variant="ghost" onClick={() => setCreated(undefined)}>
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <h3 className="font-medium">With a dedicated key</h3>
      <p className="text-sm text-muted-foreground">
        A key that you keep yourself, independent of your wallet. It is not
        stored: paste it at each visit.
      </p>
      <Label htmlFor="zeth-key">Key</Label>
      <Input
        id="zeth-key"
        type="password"
        autoComplete="off"
        placeholder="zethsk_…"
        value={text}
        onChange={(event) => {
          setText(event.target.value.trim());
          setError(undefined);
        }}
        aria-invalid={error !== undefined}
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={text === ""}>
          Use this key
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => setCreated(generateSecretKey())}
        >
          Create a new key
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </form>
  );
}
