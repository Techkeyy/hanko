import "@rainbow-me/rainbowkit/styles.css";
import "./styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { RainbowKitProvider } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { WagmiProvider } from "wagmi";
import { Header, Identity, NotDeployed } from "./components/ui";
import Home from "./pages/Home";
import Keys from "./pages/Keys";
import NewPoll from "./pages/NewPoll";
import PollPage from "./pages/Poll";
import { wagmiConfig } from "./wagmi";

const qc = new QueryClient();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={qc}>
        <RainbowKitProvider modalSize="compact">
          <BrowserRouter>
            <div className="wrap">
              <Header />
              <NotDeployed />
              <Identity />
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/keys" element={<Keys />} />
                <Route path="/new" element={<NewPoll />} />
                <Route path="/p/:id" element={<PollPage />} />
                <Route path="*" element={<Home />} />
              </Routes>
            </div>
          </BrowserRouter>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </React.StrictMode>,
);
