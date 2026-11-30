import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@mart-pos/ui/src/fonts.css";
import "@mart-pos/ui/src/tokens.css";
import "@mart-pos/ui/src/components.css";
import "./styles/checkout.css";
import { CheckoutScreen } from "./CheckoutScreen.js";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <CheckoutScreen />
    </StrictMode>,
  );
}
