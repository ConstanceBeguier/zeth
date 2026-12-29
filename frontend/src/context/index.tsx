"use client";

import { createAppKit } from "@reown/appkit/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { cookieToInitialState, WagmiProvider } from "wagmi";

import { networks, projectId, wagmiAdapter } from "@/config";
import { ZethAccountProvider } from "@/context/zeth-account";

const queryClient = new QueryClient();

createAppKit({
  adapters: [wagmiAdapter],
  projectId,
  networks,
  metadata: {
    name: "Zeth",
    description: "Shielded pool for an ERC-20 token",
    // Must match the page's origin, which wallets show and Reown checks.
    // This module also runs on the server, where there is no window
    url: typeof window === "undefined" ? "" : window.location.origin,
    icons: [],
  },
});

// Provides wagmi and React Query to the app. `cookies` restores the wallet
// state saved by the server
export default function ContextProvider({
  children,
  cookies,
}: {
  children: ReactNode;
  cookies: string | null;
}) {
  const config = wagmiAdapter.wagmiConfig;
  return (
    <WagmiProvider
      config={config}
      initialState={cookieToInitialState(config, cookies)}
    >
      <QueryClientProvider client={queryClient}>
        <ZethAccountProvider>{children}</ZethAccountProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
