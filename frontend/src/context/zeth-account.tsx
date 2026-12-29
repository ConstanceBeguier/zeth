"use client";

import {
  deriveAddress,
  deriveSecretKeyFromSignature,
  encodeAddress,
  secretKeyTypedData,
} from "@zeth/sdk";
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Address } from "viem";
import { useConnection, useSignTypedData } from "wagmi";

import { chainId } from "@/config";

export type KeySource = "wallet" | "key";

type Account = { sk: bigint; address: string; source: KeySource };

type ZethAccount = {
  // The secret key is only kept in memory
  account: Account | null;
  unlockWithWallet: () => Promise<void>;
  unlockWithKey: (sk: bigint) => void;
  lock: () => void;
};

const ZethAccountContext = createContext<ZethAccount | null>(null);

export function ZethAccountProvider({ children }: { children: ReactNode }) {
  const [unlocked, setUnlocked] = useState<{
    sk: bigint;
    source: KeySource;
    wallet?: Address;
  } | null>(null);
  const { address: wallet } = useConnection();
  const { mutateAsync: signTypedData } = useSignTypedData();

  // A key derived from a signature is dropped when the wallet changes
  const current =
    unlocked?.source === "wallet" && unlocked.wallet !== wallet
      ? null
      : unlocked;
  const account = useMemo<Account | null>(
    () =>
      current && {
        sk: current.sk,
        source: current.source,
        address: encodeAddress(deriveAddress(current.sk)),
      },
    [current],
  );

  // Two signatures, which must be equal for the key to be stable
  async function unlockWithWallet() {
    const typedData = secretKeyTypedData(chainId);
    const first = await signTypedData(typedData);
    const second = await signTypedData(typedData);
    if (first.toLowerCase() !== second.toLowerCase()) {
      throw new Error(
        "This wallet signs differently each time: use a dedicated key instead",
      );
    }
    setUnlocked({
      sk: deriveSecretKeyFromSignature(first),
      source: "wallet",
      wallet,
    });
  }

  const value: ZethAccount = {
    account,
    unlockWithWallet,
    unlockWithKey: (sk) => setUnlocked({ sk, source: "key" }),
    lock: () => setUnlocked(null),
  };
  return (
    <ZethAccountContext.Provider value={value}>
      {children}
    </ZethAccountContext.Provider>
  );
}

export function useZethAccount(): ZethAccount {
  const context = useContext(ZethAccountContext);
  if (!context) throw new Error("useZethAccount needs a ZethAccountProvider");
  return context;
}
