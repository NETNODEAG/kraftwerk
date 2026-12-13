import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { PairingGate } from "./devices";
import { Boot } from "./machine";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PairingGate>
      <Boot />
    </PairingGate>
  </StrictMode>
);
