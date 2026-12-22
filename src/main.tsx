import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { boot } from "./store";
import "./style.css";

// fonts must be ready before the placards and timeline are drawn on canvas
Promise.all([
  document.fonts.load('400 40px "Instrument Serif"'),
  document.fonts.load('500 20px "JetBrains Mono"'),
  document.fonts.load('400 20px "Inter"'),
]).finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  boot();
});
