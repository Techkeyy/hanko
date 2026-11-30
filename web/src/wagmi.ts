import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import { qorechainTestnet } from "@qorechain/evm";
import { qorexWallet } from "@qorechain/qorex-rainbowkit";
import { createConfig, http } from "wagmi";

const connectors = connectorsForWallets(
  [{ groupName: "Recommended", wallets: [() => qorexWallet({ pollAccountsOnFocus: true }), injectedWallet] }],
  { appName: "Hanko", projectId: "unused" },
);

export const wagmiConfig = createConfig({
  chains: [qorechainTestnet],
  connectors,
  transports: { [qorechainTestnet.id]: http() },
});
