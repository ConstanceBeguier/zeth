"use client";

import { useMutation } from "@tanstack/react-query";
import { decodeSecretKey, encodeSecretKey, generateSecretKey } from "@zeth/sdk";
import { useState, type FormEvent } from "react";
import { useConnection, useSwitchChain } from "wagmi";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chainId } from "@/config";
import { useZethAccount } from "@/context/zeth-account";

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <Button
      variant="outline"
      onClick={() => void navigator.clipboard.writeText(text)}
    >
      {label}
    </Button>
  );
}

function Secret({ text }: { text: string }) {
  return (
    <code className="rounded-md bg-muted p-2 text-xs break-all">{text}</code>
  );
}

function ErrorText({ message }: { message?: string }) {
  return message && <p className="text-sm text-destructive">{message}</p>;
}

export function ZethAccount() {
  const { account, lock } = useZethAccount();
  return (
    <section className="flex w-full max-w-sm flex-col gap-4">
      <h2 className="text-xl font-semibold">Zeth account</h2>
      {account ? (
        <>
          <p className="text-sm text-muted-foreground">
            Your address, to receive private notes:
          </p>
          <Secret text={account.address} />
          <div className="flex gap-2">
            <CopyButton text={account.address} label="Copy address" />
            <Button variant="ghost" onClick={lock}>
              Lock
            </Button>
          </div>
        </>
      ) : (
        <>
          <UnlockWithWallet />
          <UnlockWithKey />
        </>
      )}
    </section>
  );
}

function UnlockWithWallet() {
  const { unlockWithWallet } = useZethAccount();
  const connection = useConnection();
  const switchChain = useSwitchChain();
  const unlock = useMutation({ mutationFn: unlockWithWallet });

  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-medium">With my wallet</h3>
      <p className="text-sm text-muted-foreground">
        Nothing to save. Your wallet asks you to sign twice; only sign in the
        Zeth app.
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
        <Button onClick={() => unlock.mutate()} disabled={unlock.isPending}>
          {unlock.isPending ? "Waiting for signatures…" : "Sign with my wallet"}
        </Button>
      )}
      <ErrorText message={(unlock.error ?? switchChain.error)?.message} />
    </div>
  );
}

function UnlockWithKey() {
  const { unlockWithKey } = useZethAccount();
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<bigint>();

  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      unlockWithKey(decodeSecretKey(text));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (created !== undefined) {
    return (
      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Save your new key</h3>
        <ErrorText message="It is not stored: without it, you lose your notes." />
        <Secret text={encodeSecretKey(created)} />
        <div className="flex gap-2">
          <CopyButton text={encodeSecretKey(created)} label="Copy key" />
          <Button onClick={() => unlockWithKey(created)}>I saved it</Button>
          <Button variant="ghost" onClick={() => setCreated(undefined)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <h3 className="font-medium">With a dedicated key</h3>
      <p className="text-sm text-muted-foreground">
        Independent of your wallet, not stored: paste it at each visit.
      </p>
      <Input
        type="password"
        autoComplete="off"
        placeholder="zethsk_…"
        aria-label="Dedicated key"
        value={text}
        onChange={(event) => {
          setText(event.target.value.trim());
          setError(undefined);
        }}
        aria-invalid={error !== undefined}
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={!text}>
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
      <ErrorText message={error} />
    </form>
  );
}
