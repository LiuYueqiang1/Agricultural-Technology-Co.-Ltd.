import { MAX_BYTES, PROTOCOL, PUSH_PATH, PushError, verifySignature, validateEvent } from "./protocol.mjs";
const json = (body, status = 200) => Response.json(body, { status, headers: {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive",
} });
export function createPushHandler({ secret, store, now = Date.now }) {
  return async request => {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/api/proposal-push-health" && request.method === "GET") return json({ ok: true, protocol: PROTOCOL, scope: "070-demo-only" });
      if (url.pathname !== PUSH_PATH || url.search) return json({ error: "未找到接口。" }, 404);
      if (request.method !== "POST") return json({ error: "请求方式不支持。" }, 405);
      if (request.headers.has("origin")) return json({ error: "发布认证失败。", code: "INVALID_SIGNATURE" }, 401);
      if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") throw new PushError("发布数据格式错误。", 415, "INVALID_CONTENT_TYPE");
      if (Number(request.headers.get("content-length")) > MAX_BYTES) throw new PushError("发布数据过大。", 413, "BODY_TOO_LARGE");
      const reader = request.body?.getReader(); let raw = "", size = 0; const decoder = new TextDecoder();
      if (reader) try { while (true) { const r = await reader.read(); if (r.done) break; size += r.value.byteLength;
        if (size > MAX_BYTES) { await reader.cancel(); throw new PushError("发布数据过大。", 413, "BODY_TOO_LARGE"); }
        raw += decoder.decode(r.value, { stream: true }); } raw += decoder.decode(); } finally { reader.releaseLock(); }
      await verifySignature(raw, request.headers, secret, now());
      let event; try { event = JSON.parse(raw); } catch { throw new PushError("发布数据格式错误。"); }
      await validateEvent(event);
      return json({ ok: true, receipt: await store.accept(event) });
    } catch (e) {
      return e instanceof PushError ? json({ error: e.message, code: e.code }, e.status)
        : json({ error: "方案接收服务暂不可用。", code: "PUSH_UNAVAILABLE" }, 503);
    }
  };
}
