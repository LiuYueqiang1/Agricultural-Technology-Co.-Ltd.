// Shared, server-only contract. Keep the website copy byte-for-byte identical.
export const PROTOCOL = "xydf-proposal-push-080";
export const PUSH_PATH = "/api/proposal-publish-080";
export const PUSH_URL = "https://xydf.com.cn" + PUSH_PATH;
export const MAX_BYTES = 131072;
export const ALLOWED_NUMBERS = Object.freeze(["BJ-1FD7575F60BAEF994F52-V1", "BJ-1FD7575F60BAEF994F52-V2"]);
export class PushError extends Error {
  constructor(message, status = 422, code = "INVALID_PUBLICATION") { super(message); this.status = status; this.code = code; }
}
const bad = () => { throw new PushError("方案发布数据不符合限定范围。"); };
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const exact = (v, required, optional = []) => {
  if (!record(v) || required.some(k => !Object.hasOwn(v, k)) || Object.keys(v).some(k => !required.includes(k) && !optional.includes(k))) bad();
};
const text = (v, max = 600) => { if (typeof v !== "string" || v.length > max) bad(); };
const num = (v, max = 1e12, nullable = true) => { if (nullable && v === null) return; if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) bad(); };
const array = (v, max, min = 0) => { if (!Array.isArray(v) || v.length < min || v.length > max) bad(); };
export function validDay(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const n = Date.parse(v + "T00:00:00Z");
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === v;
}
const iso = v => { if (typeof v !== "string" || v.length > 40 || !Number.isFinite(Date.parse(v))) bad(); };
const rate = v => { if (typeof v !== "string" || !/^\d{1,12}(?:\.\d{1,8})?$/.test(v)) bad(); };
const bool = v => { if (typeof v !== "boolean") bad(); };
export function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (record(value)) return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  throw new PushError("发布数据含不支持的值。");
}
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
export async function digest(value) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)))); }
export function validatePublication(p) {
  exact(p, ["id", "revision", "proposal", "accessThrough", "revokedAt", "showItemPrices", "verifier"]);
  if (!/^[a-f0-9]{32}$/.test(p.id) || !Number.isSafeInteger(p.revision) || p.revision < 1 || !validDay(p.accessThrough)) bad();
  if (p.revokedAt !== null) iso(p.revokedAt);
  bool(p.showItemPrices);
  exact(p.verifier, ["hash", "lookup"]);
  if (!/^[a-f0-9]{64}$/.test(p.verifier.hash) || !/^proposal-code:v1:[a-f0-9]{64}$/.test(p.verifier.lookup)) bad();
  const q = p.proposal;
  exact(q, ["schemaVersion", "number", "confirmedAt", "validThrough", "demo", "groups", "goodsCents", "shippingCents", "taxCents", "totalCents", "area", "beds", "terms"]);
  if (q.schemaVersion !== 1 || q.demo !== true || !ALLOWED_NUMBERS.includes(q.number) || !validDay(q.validThrough)) bad();
  iso(q.confirmedAt);
  for (const k of ["goodsCents", "shippingCents", "taxCents", "totalCents", "area", "beds"]) num(q[k]);
  for (const k of ["goodsCents", "shippingCents", "taxCents", "totalCents", "beds"]) if (q[k] !== null && !Number.isSafeInteger(q[k])) bad();
  exact(q.terms, ["shippingTerms", "taxTerms", "delivery", "finish", "other"]);
  for (const v of Object.values(q.terms)) text(v, 1000);
  array(q.groups, 20, 1);
  for (const g of q.groups) {
    exact(g, ["name", "width", "length", "quantity", "area", "layers", "accessories", "groupCents", "perSqm", "perBed"], ["basisWidth", "pricingAdjusted", "itemPrices"]);
    text(g.name, 60); for (const k of ["width", "length", "quantity", "area", "groupCents"]) num(g[k]);
    if (g.width !== null && ![2, 3, 4].includes(g.width)) bad();
    if (g.length !== null && (g.length < 2 || g.length > 35)) bad();
    if (g.quantity !== null && (!Number.isSafeInteger(g.quantity) || g.quantity < 1)) bad();
    if (g.groupCents !== null && !Number.isSafeInteger(g.groupCents)) bad();
    rate(g.perSqm); if (g.perBed !== null) rate(g.perBed);
    if (Object.hasOwn(g, "basisWidth") && ![2, 3, 4].includes(g.basisWidth)) bad();
    if (Object.hasOwn(g, "pricingAdjusted")) bool(g.pricingAdjusted);
    array(g.layers, 64, 2); g.layers.forEach(v => text(v));
    array(g.accessories, 12); g.accessories.forEach(v => text(v));
    if (!p.showItemPrices && Object.hasOwn(g, "itemPrices")) bad();
    if (g.itemPrices) {
      exact(g.itemPrices, ["layers", "accessories"]);
      array(g.itemPrices.layers, 64); array(g.itemPrices.accessories, 12);
      if (g.itemPrices.layers.length !== g.layers.length || g.itemPrices.accessories.length !== g.accessories.length) bad();
      for (const v of g.itemPrices.layers) { exact(v, ["rate", "baseRate", "multiplier"]); num(v.rate); num(v.baseRate); num(v.multiplier, 100, false); }
      for (const v of g.itemPrices.accessories) { exact(v, ["id", "name", "rate", "unit"]); text(v.id, 100); text(v.name); text(v.unit, 30); num(v.rate); }
    }
  }
  if (new TextEncoder().encode(canonical(p)).length > MAX_BYTES - 1024) throw new PushError("方案过大。", 413, "PUBLICATION_TOO_LARGE");
  return p;
}
const pick = (v, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(v, k)).map(k => [k, v[k]]));
export function projectConfirmed(q, prices, visible) {
  return {
    ...pick(q, ["schemaVersion", "number", "confirmedAt", "validThrough", "demo", "goodsCents", "shippingCents", "taxCents", "totalCents", "area", "beds"]),
    groups: q.groups.map((g, i) => ({
      ...pick(g, ["name", "width", "length", "quantity", "area", "layers", "accessories", "groupCents", "perSqm", "perBed", "basisWidth", "pricingAdjusted"]),
      ...(visible && prices?.[i] ? { itemPrices: {
        layers: prices[i].layers.map(v => pick(v, ["rate", "baseRate", "multiplier"])),
        accessories: prices[i].accessories.map(v => pick(v, ["id", "name", "rate", "unit"])),
      } } : {}),
    })), terms: pick(q.terms, ["shippingTerms", "taxTerms", "delivery", "finish", "other"]),
  };
}
export async function makeEvent(publication, eventId = crypto.randomUUID().replaceAll("-", "")) {
  validatePublication(publication);
  return { protocol: PROTOCOL, eventId, publication, digest: await digest(publication) };
}
export async function validateEvent(e) {
  exact(e, ["protocol", "eventId", "publication", "digest"]);
  if (e.protocol !== PROTOCOL || !/^[a-f0-9]{32}$/.test(e.eventId) || !/^[a-f0-9]{64}$/.test(e.digest)) bad();
  validatePublication(e.publication);
  if (e.digest !== await digest(e.publication)) throw new PushError("发布摘要不一致。", 422, "DIGEST_MISMATCH");
  return e;
}
const signingText = (raw, stamp) => `${PROTOCOL}\nPOST\n${PUSH_PATH}\n${stamp}\n${raw}`;
const hmacKey = secret => {
  if (!/^[a-f0-9]{64}$/.test(secret ?? "")) throw new PushError("方案推送未配置。", 503, "PUSH_NOT_CONFIGURED");
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
};
export async function signedHeaders(raw, secret, now = Date.now()) {
  const stamp = String(now);
  const signature = hex(await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(signingText(raw, stamp))));
  return { "Content-Type": "application/json", "X-XYDF-Proposal-Timestamp": stamp, "X-XYDF-Proposal-Signature": signature };
}
export async function verifySignature(raw, headers, secret, now = Date.now()) {
  const key = await hmacKey(secret), stamp = headers.get("x-xydf-proposal-timestamp"), signature = headers.get("x-xydf-proposal-signature");
  if (!/^\d{13}$/.test(stamp ?? "") || Math.abs(now - Number(stamp)) > 300000 || !/^[a-f0-9]{64}$/.test(signature ?? "")) throw new PushError("发布认证失败。", 401, "INVALID_SIGNATURE");
  const bytes = Uint8Array.from(signature.match(/../g), v => parseInt(v, 16));
  if (!await crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(signingText(raw, stamp)))) throw new PushError("发布认证失败。", 401, "INVALID_SIGNATURE");
}
