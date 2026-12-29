"use client";

import {
  deriveAddress,
  deriveSecretKeyFromSignature,
  encodeAddress,
  secretKeyTypedData,
} from "@zeth/sdk";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Address } from "viem";
import { useConnection, useSignTypedData } from "wagmi";

import { chainId } from "@/config";

// Where the secret key comes from: the wallet's signature, or a dedicated key
// that the user keeps
export type KeySource = "wallet" | "key";

type Unlocked = {
  sk: bigint;
  source: KeySource;
  // Wallet that signed, for a key derived from a signature
  wallet?: Address;
};

type ZethAccount = {
  // The unlocked account, or null. Its secret key is only kept in memory
  account: { sk: bigint; address: string; source: KeySource } | null;
  // Derives the secret key from two signatures of the same EIP-712 message by
  // the connected wallet, which must be equal
  unlockWithWallet: () => Promise<void>;
  unlockWithKey: (sk: bigint) => void;
  lock: () => void;
};

const ZethAccountContext = createContext<ZethAccount | null>(null);

export function ZethAccountProvider({ children }: { children: ReactNode }) {
  const [unlocked, setUnlocked] = useState<Unlocked | null>(null);
  const { address: wallet } = useConnection();
  const { mutateAsync: signTypedData } = useSignTypedData();

  const unlockWithWallet = useCallback(async () => {
    if (wallet === undefined) throw new Error("No wallet is connected");
    const typedData = secretKeyTypedData(chainId);
    const first = await signTypedData(typedData);
    const second = await signTypedData(typedData);
    if (first.toLowerCase() !== second.toLowerCase()) {
      throw new Error(
        "This wallet gives a different signature each time, so it cannot " +
          "derive a stable Zeth key: use a dedicated key instead",
      );
    }
    setUnlocked({
      sk: deriveSecretKeyFromSignature(first),
      source: "wallet",
      wallet,
    });
  }, [wallet, signTypedData]);

  const unlockWithKey = useCallback((sk: bigint) => {
    setUnlocked({ sk, source: "key" });
  }, []);

  const lock = useCallback(() => setUnlocked(null), []);

  // A key derived from a signature belongs to the wallet that signed: it is
  // dropped when the wallet disconnects or changes
  const current =
    unlocked !== null &&
    (unlocked.source === "key" || unlocked.wallet === wallet)
      ? unlocked
      : null;

  const value = useMemo<ZethAccount>(
    () => ({
      account:
        current === null
          ? null
          : {
              sk: current.sk,
              address: encodeAddress(deriveAddress(current.sk)),
              source: current.source,
            },
      unlockWithWallet,
      unlockWithKey,
      lock,
    }),
    [current, unlockWithWallet, unlockWithKey, lock],
  );

  return (
    <ZethAccountContext.Provider value={value}>
      {children}
    </ZethAccountContext.Provider>
  );
}

export function useZethAccount(): ZethAccount {
  const context = useContext(ZethAccountContext);
  if (context === null) {
    throw new Error("useZethAccount must be used inside ZethAccountProvider");
  }
  return context;
}
