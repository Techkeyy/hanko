import "@rainbow-me/rainbowkit/styles.css";
import "./styles.css";
import React, { type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { WagmiProvider } from "wagmi";
import { AppFooter, Header, Identity, NotDeployed } from "./components/ui";
import Home from "./pages/Home";
import Keys from "./pages/Keys";
import NewPoll from "./pages/NewPoll";
import PollPage from "./pages/Poll";
import { wagmiConfig } from "./wagmi";

const qc = new QueryClient();

function AppPage({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="wrap">
        <NotDeployed />
        <Identity />
        {children}
      </div>
      <AppFooter />
    </>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <RainbowKitProvider modalSize="compact" theme={darkTheme({ accentColor: "#bd351d", accentColorForeground: "#fff8ea", borderRadius: "small", fontStack: "system" })}>
          <BrowserRouter>
            <Header />
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/keys" element={<AppPage><Keys /></AppPage>} />
              <Route path="/new" element={<AppPage><NewPoll /></AppPage>} />
              <Route path="/p/:id" element={<AppPage><PollPage /></AppPage>} />
              <Route path="*" element={<Home />} />
            </Routes>
          </BrowserRouter>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </React.StrictMode>,
);
