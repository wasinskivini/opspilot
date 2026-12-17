// Entrada da tela, e o único módulo que importa CSS: o Node, que roda os testes, não o carrega (017, research R2).
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles/tokens.css";
import "./styles/app.css";

createRoot(document.getElementById("root")!).render(<App />);
