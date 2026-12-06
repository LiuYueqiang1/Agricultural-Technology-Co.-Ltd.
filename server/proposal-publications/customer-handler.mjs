import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CustomerAccessError } from "./customer-access.mjs";

export const CUSTOMER_PATH = "/quote-test-073/";
export const CUSTOMER_API = CUSTOMER_PATH + "api/customer-proposal";
export const CUSTOMER_MAX_BYTES = 2048;
const headers = {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
};
const json = (body, status = 200) => Response.json(body, { status, headers });
export function createCustomerHandler({ store, publicRoot, origin = "https://xydf.com.cn", now = Date.now }) {
  // Read an explicit allowlist once at startup. No filesystem path is derived from a request.
  const assets = new Map();
  for (const name of readdirSync(join(publicRoot, "assets"))) {
    if (!/^[a-zA-Z0-9_-]+\.(js|css)$/.test(name)) continue;
    assets.set(CUSTOMER_PATH + "assets/" + name, {
      bytes: readFileSync(join(publicRoot, "assets", name)),
      type: name.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8",
    });
  }
  const index = readFileSync(join(publicRoot, "index.html"));
  return async request => {
    const url = new URL(request.url);
    try {
      if (url.pathname === CUSTOMER_API) {
        if (request.method !== "POST") return json({ error: "请通过口令入口查看方案。" }, 405);
        if (url.search) return json({ error: "请求格式不正确。" }, 400);
        if ((request.headers.has("origin") && request.headers.get("origin") !== origin) || request.headers.get("sec-fetch-site") === "cross-site") return json({ error: "请在本站重新输入口令。" }, 403);
        if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") return json({ error: "请求格式不正确。" }, 415);
        if (Number(request.headers.get("content-length")) > CUSTOMER_MAX_BYTES) return json({ error: "请求内容过长。" }, 413);
        const reader = request.body?.getReader(); let size = 0; const parts = [];
        if (reader) try { while (true) { const r = await reader.read(); if (r.done) break; size += r.value.length;
          if (size > CUSTOMER_MAX_BYTES) { await reader.cancel(); return json({ error: "请求内容过长。" }, 413); } parts.push(r.value); } } finally { reader.releaseLock(); }
        let input; try { input = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { return json({ error: "请求格式不正确。" }, 400); }
        if (!input || Array.isArray(input) || typeof input !== "object" || Object.keys(input).some(k => !["key", "passcode"].includes(k))
          || typeof input.passcode !== "string" || ("key" in input && typeof input.key !== "string")) return json({ error: "请求格式不正确。" }, 400);
        return json(await store.readForCustomer(input, now));
      }
      if (!["GET", "HEAD"].includes(request.method)) return json({ error: "请求方式不支持。" }, 405);
      if (url.pathname === CUSTOMER_PATH.slice(0, -1)) return new Response(null, { status: 308, headers: { ...headers, Location: CUSTOMER_PATH + url.search } });
      const asset = assets.get(url.pathname);
      if (asset && !url.search) return new Response(request.method === "HEAD" ? null : asset.bytes, { headers: { ...headers, "Content-Type": asset.type } });
      if (url.pathname === CUSTOMER_PATH && [...url.searchParams.keys()].every(k => k === "key")) return new Response(request.method === "HEAD" ? null : index, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
      return json({ error: "未找到页面。" }, 404);
    } catch (e) {
      return e instanceof CustomerAccessError ? json({ error: e.message, code: e.code }, e.status)
        : json({ error: "暂时无法核验方案，请稍后重新输入口令。", code: "PROPOSAL_UNAVAILABLE" }, 503);
    }
  };
}
