import React from "react";
import { createRoot } from "react-dom/client";
import { TonConnectUIProvider } from "@tonconnect/ui-react";
import "./styles/nexmine.css";
import App from "./App.jsx";
import { initTelegram } from "./lib/telegram.js";

const MANIFEST_URL = import.meta.env.VITE_APP_URL
  ? `${import.meta.env.VITE_APP_URL}/tonconnect-manifest.json`
  : `${window.location.origin}/tonconnect-manifest.json`;

initTelegram();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <TonConnectUIProvider manifestUrl={MANIFEST_URL}>
      <App />
    </TonConnectUIProvider>
  </React.StrictMode>
);
