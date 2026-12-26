import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./map/map.css";
import { MapApp } from "./map/MapApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MapApp />
  </StrictMode>
);
