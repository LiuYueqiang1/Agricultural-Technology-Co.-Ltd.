import { createServer } from "node:http";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isIP } from "node:net";
import { PublicationStore } from "./store.mjs";
import { createPushHandler } from "./handler.mjs";
import { MAX_BYTES } from "./protocol.mjs";
const secret = process.env.XYDF_PROPOSAL_PUSH_SECRET;
if (!/^[a-f0-9]{64}$/.test(secret ?? "")) throw new Error("A dedicated proposal push secret is required");
const file = process.env.XYDF_PROPOSAL_DB || "/var/lib/xydf-proposal-push-080/publications.sqlite";
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
const store = new PublicationStore(file); chmodSync(file, 0o600);
const handle = createPushHandler({ secret, store });
const requests = new Map();
const server = createServer(async (req, res) => {
  try {
    const forwarded = req.headers["x-real-ip"];
    const now = Date.now(), ip = typeof forwarded === "string" && isIP(forwarded) ? forwarded : req.socket.remoteAddress ?? "local";
    for (const [key, v] of requests) if (v.until <= now) requests.delete(key);
    if (!requests.has(ip) && requests.size >= 2048) { res.writeHead(429, { "Cache-Control": "no-store", "Retry-After": "60" }); res.end(); return; }
    const entry = requests.get(ip) ?? { n: 0, until: now + 60000 }; requests.set(ip, entry);
    if (++entry.n > 120) { res.writeHead(429, { "Cache-Control": "no-store", "Retry-After": "60" }); res.end(); return; }
    if (Number(req.headers["content-length"]) > MAX_BYTES) { res.writeHead(413, { "Cache-Control": "no-store" }); res.end(); return; }
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > MAX_BYTES) { res.writeHead(413, { "Cache-Control": "no-store" }); res.end(); return; } chunks.push(chunk); }
    const body = Buffer.concat(chunks);
    const response = await handle(new Request("https://xydf.com.cn" + req.url, { method: req.method, headers: req.headers, ...(body.length ? { body } : {}) }));
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(503, { "Cache-Control": "no-store" }); res.end(); }
});
server.requestTimeout = 15000; server.headersTimeout = 10000; server.maxRequestsPerSocket = 50;
server.listen(Number(process.env.XYDF_PROPOSAL_PUSH_PORT || 8793), "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => { store.close(); process.exit(0); }));
