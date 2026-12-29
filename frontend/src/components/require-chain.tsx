"use client";

import type { ReactNode } from "react";
import { useConnection, useSwitchChain } from "wagmi";

import { Button } from "@/components/ui/button";
import { chainId } from "@/config";

// Shows `children` once a wallet is connected to the deployment's chain
export function RequireChain({ children }: { children: ReactNode }) {
  const connection = useConnection();
  const switchChain = useSwitchChain();

  if (!connection.isConnected) {
    return (
      <p className="text-sm text-muted-foreground">Connect a wallet first.</p>
    );
  }
  if (connection.chainId === chainId) return children;
  return (
    <>
      <Button
        type="button"
        onClick={() => switchChain.mutate({ chainId })}
        disabled={switchChain.isPending}
      >
        Switch network
      </Button>
      {switchChain.error && (
        <p className="text-sm text-destructive">{switchChain.error.message}</p>
      )}
    </>
  );
}
