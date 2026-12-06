import { createServer } from "node:http";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { isIP } from "node:net";
import { PublicationStore } from "./store.mjs";
import { createPushHandler } from "./handler.mjs";
import { MAX_BYTES } from "./protocol.mjs";
import { createCustomerHandler, CUSTOMER_PATH, CUSTOMER_API, CUSTOMER_MAX_BYTES } from "./customer-handler.mjs";
const secret = process.env.XYDF_PROPOSAL_PUSH_SECRET;
if (!/^[a-f0-9]{64}$/.test(secret ?? "")) throw new Error("A dedicated proposal push secret is required");
const file = process.env.XYDF_PROPOSAL_DB || "/var/lib/xydf-proposal-push-080/publications.sqlite";
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
const store = new PublicationStore(file); chmodSync(file, 0o600);
const handle = createPushHandler({ secret, store });
const origin = process.env.XYDF_CUSTOMER_ORIGIN || "https://xydf.com.cn";
const customer = process.env.XYDF_CUSTOMER_VIEWER_REVISION === "081"
  ? createCustomerHandler({ store, origin, publicRoot: join(import.meta.dirname, "public") }) : null;
const requests = new Map();
const server = createServer(async (req, res) => {
  try {
    const forwarded = req.headers["x-real-ip"];
    const now = Date.now(), ip = typeof forwarded === "string" && isIP(forwarded) ? forwarded : req.socket.remoteAddress ?? "local";
    for (const [key, v] of requests) if (v.until <= now) requests.delete(key);
    if (!requests.has(ip) && requests.size >= 2048) { res.writeHead(429, { "Cache-Control": "no-store", "Retry-After": "60" }); res.end(); return; }
    const entry = requests.get(ip) ?? { n: 0, until: now + 60000 }; requests.set(ip, entry);
    if (++entry.n > 120) { res.writeHead(429, { "Cache-Control": "no-store", "Retry-After": "60" }); res.end(); return; }
    const pathname = new URL(req.url, origin).pathname;
    const limit = pathname === CUSTOMER_API ? CUSTOMER_MAX_BYTES : MAX_BYTES;
    if (Number(req.headers["content-length"]) > limit) { res.writeHead(413, { "Cache-Control": "no-store" }); res.end(); return; }
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) { res.writeHead(413, { "Cache-Control": "no-store" }); res.end(); return; } chunks.push(chunk); }
    const body = Buffer.concat(chunks);
    const route = customer && (pathname === CUSTOMER_PATH.slice(0, -1) || pathname.startsWith(CUSTOMER_PATH)) ? customer : handle;
    const response = await route(new Request(origin + req.url, { method: req.method, headers: req.headers, ...(body.length ? { body } : {}) }));
    res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(503, { "Cache-Control": "no-store" }); res.end(); }
});
server.requestTimeout = 15000; server.headersTimeout = 10000; server.maxRequestsPerSocket = 50;
server.listen(Number(process.env.XYDF_PROPOSAL_PUSH_PORT || 8793), "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.close(() => { store.close(); process.exit(0); }));
