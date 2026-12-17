// `npm run fake-api -w web`: a API falsa em HTTP, para ver a tela no navegador sem modelo e sem custo. `PORT` troca a porta.
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { createFakeApi, SCENARIOS } from "./fake-api.ts";

const port = Number(process.env.PORT ?? 3001);
const ORIGIN = "http://localhost:5173";
const api = createFakeApi({ wait: () => sleep(1200) });

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", ORIGIN);
  res.setHeader("Vary", "Origin");
  res.setHeader("Connection", "close"); // como o servidor: sem isso, o Chrome reenvia o POST cuja conexão caiu (research R10)
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    return void res.writeHead(204).end();
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks).toString();
  console.log(`${req.method} ${req.url} ${body}`);
  try {
    const request = new Request(`http://127.0.0.1:${port}${req.url}`, {
      method: req.method!,
      ...(req.method === "POST" ? { body } : {}),
    });
    const response = await api.handle(request);
    res.writeHead(response.status, { "content-type": response.headers.get("content-type") ?? "text/plain" });
    res.end(await response.text());
  } catch {
    req.socket.destroy(); // o roteiro da conexão que cai
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`API falsa em http://127.0.0.1:${port}, para a tela em ${ORIGIN}. O que a mensagem contém escolhe a resposta:`);
  for (const [trigger, effect] of SCENARIOS) console.log(`  ${trigger}: ${effect}`);
});
