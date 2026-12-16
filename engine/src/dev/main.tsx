import { LucideProvider } from "lucide-react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./style.css";

createRoot(document.getElementById("app")!).render(
  <LucideProvider size={15} strokeWidth={1.85}>
    <App />
  </LucideProvider>,
);
