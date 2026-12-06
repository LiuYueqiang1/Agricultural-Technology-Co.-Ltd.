import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { PublicationStore } from "../store.mjs";
import { createPushHandler } from "../handler.mjs";
import { ALLOWED_NUMBERS, canonical, digest, makeEvent, MAX_BYTES, PUSH_PATH, signedHeaders, validatePublication } from "../protocol.mjs";
const secret = "a".repeat(64);
export function fixture(visible = false, number = ALLOWED_NUMBERS[0]) {
  return { id: "1".repeat(32), revision: 1, accessThrough: "2099-12-31", revokedAt: null, showItemPrices: visible,
    verifier: { hash: "2".repeat(64), lookup: "proposal-code:v1:" + "3".repeat(64) },
    proposal: { schemaVersion: 1, number, demo: true, confirmedAt: "2026-12-01T00:00:00Z", validThrough: "2099-12-01",
      goodsCents: null, shippingCents: 0, taxCents: 0, totalCents: null, area: null, beds: null,
      terms: { shippingTerms: "演示", taxTerms: "演示", delivery: "", finish: "", other: "" },
      groups: [{ name: "内存测试", width: null, length: null, quantity: null, area: null, groupCents: null,
        perSqm: "8.9", perBed: null, basisWidth: 3, layers: ["合成表层", "合成底层"], accessories: [],
        ...(visible ? { itemPrices: { layers: [{ rate: 1, baseRate: 1, multiplier: 1 }, { rate: 1.1, baseRate: 1, multiplier: 1.1 }], accessories: [] } } : {}) }],
    } };
}
const call = async (handler, event, headers) => { const raw = typeof event === "string" ? event : canonical(event);
  const r = await handler(new Request("https://xydf.com.cn" + PUSH_PATH, { method: "POST", headers: headers ?? await signedHeaders(raw, secret), body: raw }));
  return { status: r.status, data: await r.json() }; };

test("valid signature persists, reads back and safely retries after restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "xydf-push-080-")), file = join(dir, "test.sqlite"); let store;
  try {
    store = new PublicationStore(file); const event = await makeEvent(fixture());
    const first = await call(createPushHandler({ secret, store }), event);
    assert.equal(first.status, 200); assert.equal(first.data.receipt.readbackVerified, true); assert.equal(first.data.receipt.duplicate, false);
    store.close(); store = new PublicationStore(file);
    const again = await call(createPushHandler({ secret, store }), event);
    assert.equal(again.status, 200); assert.equal(again.data.receipt.digest, event.digest); assert.equal(again.data.receipt.duplicate, true);
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM publications").get().n, 1);
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM receipts").get().n, 1);
  } finally { store?.close(); for (const suffix of ["", "-wal", "-shm"]) if (existsSync(file + suffix)) unlinkSync(file + suffix); rmdirSync(dir); }
});
test("unsigned, tampered, expired, wrong-purpose and browser-origin pushes cannot write", async () => {
  const store = new PublicationStore(":memory:"), handler = createPushHandler({ secret, store });
  try {
    const event = await makeEvent(fixture()), raw = canonical(event), valid = await signedHeaders(raw, secret);
    assert.equal((await call(handler, event, { "Content-Type": "application/json" })).status, 401);
    assert.equal((await call(handler, raw + " ", valid)).status, 401);
    assert.equal((await call(handler, event, await signedHeaders(raw, secret, Date.now() - 301000))).status, 401);
    assert.equal((await call(handler, event, { ...valid, Origin: "https://xydf.com.cn" })).status, 401);
    assert.equal((await call(handler, event, { ...valid, "X-XYDF-Proposal-Signature": "b".repeat(64) })).status, 401);
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM publications").get().n, 0);
  } finally { store.close(); }
});
test("exact 070 demo scope and internal-field defenses", async () => {
  const store = new PublicationStore(":memory:"), handler = createPushHandler({ secret, store });
  try {
    for (const mutate of [p => p.proposal.demo = false, p => p.proposal.number += "-extra", p => p.proposal.number = "BJ-OTHER-V1",
      p => p.verifier.sealedPasscode = "secret", p => p.proposal.cost = 1, p => p.proposal.groups[0].itemPrices = fixture(true).proposal.groups[0].itemPrices]) {
      const p = fixture(); mutate(p);
      const event = { protocol: "xydf-proposal-push-080", eventId: "4".repeat(32), publication: p, digest: await digest(p) };
      assert.equal((await call(handler, event)).status, 422);
    }
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM publications").get().n, 0);
    validatePublication(fixture(true, ALLOWED_NUMBERS[1]));
  } finally { store.close(); }
});
test("new revision wins; old events cannot undo revocation or changed prices", async () => {
  const store = new PublicationStore(":memory:");
  try {
    const p = fixture(true), old = await makeEvent(p); await store.accept(old);
    const next = structuredClone(p); next.revision = 2; next.showItemPrices = false; delete next.proposal.groups[0].itemPrices;
    next.revokedAt = new Date().toISOString(); const revoked = await makeEvent(next); await store.accept(revoked);
    await assert.rejects(store.accept(old), e => e.code === "STALE_PUBLICATION");
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM credential_lookup").get().n, 0);
    const stored = JSON.parse(store.db.prepare("SELECT payload FROM publications").get().payload);
    assert.equal(stored.revision, 2); assert.ok(stored.revokedAt); assert.ok(!stored.proposal.groups[0].itemPrices);
    const clash = structuredClone(next); clash.accessThrough = "2099-12-30";
    await assert.rejects(store.accept(await makeEvent(clash)), e => e.code === "REVISION_CONFLICT");
  } finally { store.close(); }
});
test("credential collision rolls back publication, receipt and lookup together", async () => {
  const store = new PublicationStore(":memory:");
  try {
    await store.accept(await makeEvent(fixture()));
    const other = fixture(false, ALLOWED_NUMBERS[1]); other.id = "5".repeat(32);
    await assert.rejects(store.accept(await makeEvent(other)));
    for (const table of ["publications", "receipts", "credential_lookup"]) assert.equal(store.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 1);
  } finally { store.close(); }
});
test("mismatched event ID and persisted payload corruption cannot receive success", async () => {
  const store = new PublicationStore(":memory:");
  try {
    const event = await makeEvent(fixture()); await store.accept(event);
    const changed = fixture(); changed.revision = 2;
    await assert.rejects(store.accept(await makeEvent(changed, event.eventId)), e => e.code === "EVENT_CONFLICT");
    store.db.prepare("UPDATE publications SET payload=? WHERE id=?").run(JSON.stringify({ broken: true }), event.publication.id);
    await assert.rejects(store.accept(event), e => e.code === "READBACK_FAILED");
  } finally { store.close(); }
});
test("body limits, generic health and unavailable configuration disclose no scheme data", async () => {
  const store = new PublicationStore(":memory:"), handler = createPushHandler({ secret, store });
  try {
    const big = " ".repeat(MAX_BYTES + 1);
    assert.equal((await call(handler, big)).status, 413);
    const health = await handler(new Request("https://xydf.com.cn/api/proposal-push-health"));
    assert.equal(health.status, 200); assert.ok(!JSON.stringify(await health.json()).includes("BJ-"));
    const r = await handler(new Request("https://xydf.com.cn/quote-test-073/")); assert.equal(r.status, 404);
    const missing = createPushHandler({ secret: "", store }); assert.equal((await call(missing, await makeEvent(fixture()))).status, 503);
  } finally { store.close(); }
});
test("actual Node HTTP service accepts signed pushes without exposing a customer read route", async () => {
  const dir = mkdtempSync(join(tmpdir(), "xydf-http-080-")), file = join(dir, "test.sqlite");
  const reservation = createServer(); reservation.listen(0, "127.0.0.1"); await once(reservation, "listening");
  const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
  const child = spawn(process.execPath, [new URL("../server.mjs", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")], {
    env: { ...process.env, XYDF_PROPOSAL_PUSH_SECRET: secret, XYDF_PROPOSAL_PUSH_PORT: String(port), XYDF_PROPOSAL_DB: file }, stdio: "ignore",
  });
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { const h = await fetch(`http://127.0.0.1:${port}/api/proposal-push-health`); if (h.ok) { ready = true; break; } } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(ready, "native HTTP service must start");
    const raw = canonical(await makeEvent(fixture())), endpoint = `http://127.0.0.1:${port}${PUSH_PATH}`;
    const accepted = await fetch(endpoint, { method: "POST", headers: await signedHeaders(raw, secret), body: raw });
    assert.equal(accepted.status, 200); assert.equal((await accepted.json()).receipt.readbackVerified, true);
    assert.equal((await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: raw })).status, 401);
    assert.equal((await fetch(`http://127.0.0.1:${port}/quote-test-073/`)).status, 404);
    assert.ok(existsSync(file));
  } finally {
    if (child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; }
    for (const suffix of ["", "-wal", "-shm"]) if (existsSync(file + suffix)) unlinkSync(file + suffix); rmdirSync(dir);
  }
});
