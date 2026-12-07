import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./pulse/pulse.css";
import { PulseApp } from "./pulse/PulseApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PulseApp />
  </StrictMode>
);
