import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Porta fixa: em outra, a origem mudaria, e a API recusaria a tela (017, research R9).
const server = { port: 5173, strictPort: true };

export default defineConfig({ base: "/opspilot/", plugins: [react()], server, preview: server });
