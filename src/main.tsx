import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/fonts.css";
import "./styles/mobile.css";
import { App } from "./App";
import "./styles/menus.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
