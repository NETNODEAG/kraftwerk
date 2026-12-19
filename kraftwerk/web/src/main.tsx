import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { loadLang } from "./i18n";

// The language's texts first (i18n.tsx): the app's modules translate where they are written.
void loadLang().then(async () => {
  const [{ PairingGate }, { Boot }] = await Promise.all([import("./devices"), import("./machine")]);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <PairingGate>
        <Boot />
      </PairingGate>
    </StrictMode>
  );
});
