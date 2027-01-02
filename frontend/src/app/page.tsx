import { MintForm } from "@/components/mint-form";
import { ShieldForm } from "@/components/shield-form";
import { TokenBalance } from "@/components/token-balance";
import { TokenName } from "@/components/token-name";
import { TransferForm } from "@/components/transfer-form";
import { UnshieldForm } from "@/components/unshield-form";
import { ZethAccount } from "@/components/zeth-account";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-16">
      <h1 className="text-3xl font-semibold">Zeth</h1>
      <TokenName />
      <appkit-button />
      <TokenBalance />
      <ZethAccount />
      <MintForm />
      <ShieldForm />
      <TransferForm />
      <UnshieldForm />
    </main>
  );
}
