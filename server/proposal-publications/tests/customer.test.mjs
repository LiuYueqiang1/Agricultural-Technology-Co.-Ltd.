import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PublicationStore } from "../store.mjs";
import { digest, canonical, makeEvent, ALLOWED_NUMBERS } from "../protocol.mjs";
import { passcodeLookup, readCustomerPublication, LOCKED_MESSAGE } from "../customer-access.mjs";
import { createCustomerHandler, CUSTOMER_API, CUSTOMER_MAX_BYTES } from "../customer-handler.mjs";

const code = "ABCDEFGHJKLMNPQR", now = () => Date.parse("2026-12-06T12:00:00+08:00");
async function publication(visible = false, version = 0, passcode = code) {
  const id = String(version + 1).repeat(32);
  return { id, revision: 1, accessThrough: "2026-12-15", revokedAt: null, showItemPrices: visible,
    verifier: { hash: await digest([id, passcode]), lookup: await passcodeLookup(passcode) },
    proposal: { schemaVersion: 1, number: ALLOWED_NUMBERS[version], demo: true, confirmedAt: "2026-12-01T00:00:00Z", validThrough: "2026-12-08",
      goodsCents: null, shippingCents: 0, taxCents: 0, totalCents: null, area: null, beds: null,
      terms: { shippingTerms: "演示", taxTerms: "演示", delivery: "", finish: "", other: "" },
      groups: [{ name: "合成测试配置", width: null, length: null, quantity: null, area: null, groupCents: null,
        perSqm: "8.95", perBed: null, basisWidth: 3, layers: ["合成表层", "合成底层"], accessories: [],
        ...(visible ? { itemPrices: { layers: [{ rate: 1, baseRate: 1, multiplier: 1 }, { rate: 1.12, baseRate: 1, multiplier: 1 + .35 / 3 }], accessories: [] } } : {}) }],
    } };
}
const locked = error => error.status === 403 && error.code === "PROPOSAL_LOCKED" && error.message === LOCKED_MESSAGE;
const publicRoot = new URL("../public/", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");

test("compatible passcode normalization, optional links and response boundary", async () => {
  const store = new PublicationStore(":memory:");
  try {
    const p = await publication(); await store.accept(await makeEvent(p));
    const view = await store.readForCustomer({ passcode: " abcd-efgh-jklm-npqr " }, now);
    assert.deepEqual(Object.keys(view).sort(), ["expired", "proposal", "publicationRevision"]);
    assert.deepEqual(view.proposal, p.proposal); assert.equal(view.expired, false);
    assert.ok(!/verifier|lookup|accessThrough|hash/.test(JSON.stringify(view)));
    assert.equal((await store.readForCustomer({ passcode: code, key: p.id }, now)).publicationRevision, 1);
    for (const input of [{ passcode: "wrong" }, { passcode: "A".repeat(16) }, { passcode: code, key: "2".repeat(32) }, { passcode: code, key: "bad" }, { passcode: "A".repeat(65) }]) {
      await assert.rejects(store.readForCustomer(input, now), locked);
    }
  } finally { store.close(); }
});
test("two passcodes cannot cross their link identities", async () => {
  const store = new PublicationStore(":memory:");
  try {
    const p1 = await publication(), p2 = await publication(true, 1, "RSTUVWXY23456789");
    await store.accept(await makeEvent(p1)); await store.accept(await makeEvent(p2));
    await assert.rejects(store.readForCustomer({ passcode: code, key: p2.id }, now), locked);
    const visible = await store.readForCustomer({ passcode: "RSTUVWXY23456789" }, now);
    assert.ok(visible.proposal.groups[0].itemPrices); assert.equal(visible.proposal.number, ALLOWED_NUMBERS[1]);
  } finally { store.close(); }
});
test("Beijing expiry boundary; quote expiry warns and access expiry denies", async () => {
  const store = new PublicationStore(":memory:");
  try {
    await store.accept(await makeEvent(await publication()));
    assert.equal((await store.readForCustomer({ passcode: code }, () => Date.parse("2026-12-08T23:59:59.999+08:00"))).expired, false);
    assert.equal((await store.readForCustomer({ passcode: code }, () => Date.parse("2026-12-09T00:00:00+08:00"))).expired, true);
    assert.ok(await store.readForCustomer({ passcode: code }, () => Date.parse("2026-12-15T23:59:59.999+08:00")));
    await assert.rejects(store.readForCustomer({ passcode: code }, () => Date.parse("2026-12-16T00:00:00+08:00")), locked);
  } finally { store.close(); }
});
test("latest pushed permission and revocation take effect for view and export reads", async () => {
  const store = new PublicationStore(":memory:");
  try {
    const p = await publication(true); await store.accept(await makeEvent(p));
    assert.ok((await store.readForCustomer({ passcode: code }, now)).proposal.groups[0].itemPrices);
    p.revision++; p.showItemPrices = false; delete p.proposal.groups[0].itemPrices; await store.accept(await makeEvent(p));
    assert.ok(!(await store.readForCustomer({ passcode: code }, now)).proposal.groups[0].itemPrices);
    p.revision++; p.revokedAt = "2026-12-06T00:00:00Z"; await store.accept(await makeEvent(p));
    await assert.rejects(store.readForCustomer({ passcode: code }, now), locked);
    await assert.rejects(store.readForCustomer({ passcode: code, key: p.id }, now), locked);
  } finally { store.close(); }
});
test("a publication changed during verification cannot return the earlier authorization", async () => {
  const store = new PublicationStore(":memory:");
  try {
    const p = await publication(true); await store.accept(await makeEvent(p));
    p.revision++; p.revokedAt = "2026-12-06T00:00:00Z";
    const raw = canonical(p), hash = await digest(p); let changed = false;
    const racingDB = { prepare(sql) {
      if (sql === "SELECT revision,digest FROM publications WHERE id=?" && !changed) {
        changed = true;
        store.db.prepare("UPDATE publications SET revision=?,digest=?,payload=?").run(p.revision, hash, raw);
        store.db.prepare("DELETE FROM credential_lookup").run();
      }
      return store.db.prepare(sql);
    } };
    await assert.rejects(readCustomerPublication(racingDB, { passcode: code, key: p.id }, now), locked);
    assert.ok(changed);
  } finally { store.close(); }
});
test("persisted corrupt, internal and out-of-scope records fail closed", async () => {
  for (const mutate of [p => p.proposal.demo = false, p => p.proposal.number = "BJ-REAL-V1", p => p.proposal.cost = 3,
    p => p.verifier.sealedPasscode = "hidden", p => p.proposal.groups[0].perSqm = "not-a-price"]) {
    const store = new PublicationStore(":memory:");
    try {
      const p = await publication(); await store.accept(await makeEvent(p)); mutate(p);
      store.db.prepare("UPDATE publications SET payload=?,digest=?").run(canonical(p), await digest(p));
      await assert.rejects(store.readForCustomer({ passcode: code }, now), e => e.status === 503);
    } finally { store.close(); }
  }
  const store = new PublicationStore(":memory:");
  try {
    await store.accept(await makeEvent(await publication()));
    store.db.prepare("UPDATE publications SET payload='{}'").run();
    await assert.rejects(store.readForCustomer({ passcode: code }, now), e => e.status === 503);
  } finally { store.close(); }
});
test("legacy hidden prices are removed even when persisted in a historic snapshot", async () => {
  const store = new PublicationStore(":memory:");
  try {
    const p = await publication(true); await store.accept(await makeEvent(p)); p.showItemPrices = false;
    store.db.prepare("UPDATE publications SET payload=?,digest=?").run(canonical(p), await digest(p));
    const view = await store.readForCustomer({ passcode: code }, now);
    assert.ok(!JSON.stringify(view).includes("itemPrices"));
  } finally { store.close(); }
});
test("read survives restart and a missing credential index never grants access", async () => {
  const dir = mkdtempSync(join(tmpdir(), "xydf-read-081-")), file = join(dir, "test.sqlite"); let store;
  try {
    store = new PublicationStore(file); const p = await publication(); await store.accept(await makeEvent(p)); store.close();
    store = new PublicationStore(file); assert.equal((await store.readForCustomer({ passcode: code }, now)).proposal.number, ALLOWED_NUMBERS[0]);
    store.db.prepare("DELETE FROM credential_lookup").run();
    await assert.rejects(store.readForCustomer({ passcode: code, key: p.id }, now), locked);
  } finally { store?.close(); for (const suffix of ["", "-wal", "-shm"]) try { unlinkSync(file + suffix); } catch {} rmdirSync(dir); }
});
test("customer API shape, same-origin policy and bounded request body", async () => {
  const store = new PublicationStore(":memory:"), handler = createCustomerHandler({ store, publicRoot, now });
  const request = (body, headers = {}, path = CUSTOMER_API, method = "POST") => handler(new Request("https://xydf.com.cn" + path, { method,
    headers: { "Content-Type": "application/json", ...headers }, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) }));
  try {
    await store.accept(await makeEvent(await publication()));
    const success = await request({ passcode: code }, { Origin: "https://xydf.com.cn" });
    assert.equal(success.status, 200); assert.match(success.headers.get("cache-control"), /no-store/);
    assert.equal((await request({ passcode: code }, { Origin: "https://other.example" })).status, 403);
    assert.equal((await request({ passcode: code }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
    for (const body of [null, [], { passcode: code, showItemPrices: true }, { passcode: code, key: null }, "{"]) assert.equal((await request(body)).status, 400);
    assert.equal((await request(" ".repeat(CUSTOMER_MAX_BYTES + 1))).status, 413);
    assert.equal((await request({ passcode: code }, { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await request({}, {}, CUSTOMER_API + "?passcode=bad")).status, 400);
    assert.equal((await request(null, {}, CUSTOMER_API, "GET")).status, 405);
    const denied = await request({ passcode: "bad" }); assert.equal(denied.status, 403); assert.equal((await denied.json()).error, LOCKED_MESSAGE);
  } finally { store.close(); }
});
test("static allowlist serves only reviewed assets with no embedded scheme or credentials", async () => {
  const store = new PublicationStore(":memory:"), handler = createCustomerHandler({ store, publicRoot, now });
  try {
    const page = await handler(new Request("https://xydf.com.cn/quote-test-073/")); assert.equal(page.status, 200);
    const html = await page.text(); assert.ok(!html.includes("BJ-")); assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    const asset = html.match(/src="([^"]+\.js)"/)[1]; assert.equal((await handler(new Request("https://xydf.com.cn" + asset))).status, 200);
    const js = readFileSync(join(publicRoot, "assets", asset.split("/").at(-1)), "utf8");
    for (const forbidden of ["XYDF_PROPOSAL_PUSH_SECRET", "proposal-code:v1:", "sealedPasscode", "publications.sqlite", "serviceBearer"]) assert.ok(!js.includes(forbidden), forbidden);
    for (const path of ["/quote-test-073/store.mjs", "/quote-test-073/build-source.json", "/quote-test-073/assets/unknown.js", "/quote-test-073/api/list", "/quote-test-073/%2e%2e/%2e%2e/etc/passwd"]) assert.equal((await handler(new Request("https://xydf.com.cn" + path))).status, 404);
    const redirect = await handler(new Request("https://xydf.com.cn/quote-test-073?key=" + "1".repeat(32))); assert.equal(redirect.status, 308); assert.match(redirect.headers.get("location"), /\/\?key=/);
  } finally { store.close(); }
});
