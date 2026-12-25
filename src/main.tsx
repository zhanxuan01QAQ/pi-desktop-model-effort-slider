import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./preview.css";
import "./components/model-effort/effort-theme.css";

const container = document.getElementById("root");
if (!container) throw new Error("root element not found");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
