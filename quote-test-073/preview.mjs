// Local synthetic fixtures only. Never copy this script or its database to ECS.
import { mkdtempSync, unlinkSync, rmdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { PublicationStore } from "../server/proposal-publications/store.mjs";
import { digest, makeEvent, ALLOWED_NUMBERS } from "../server/proposal-publications/protocol.mjs";
import { passcodeLookup } from "../server/proposal-publications/customer-access.mjs";
if (!process.argv.includes("--local-fixture")) throw new Error("Requires --local-fixture");
const dir = mkdtempSync(join(tmpdir(), "xydf-preview-081-")), file = join(dir, "preview.sqlite");
const store = new PublicationStore(file);
const codes = ["ABCDEFGHJKLMNPQR", "RSTUVWXY23456789"];
for (const [v, code] of codes.entries()) {
  const id = String(v + 1).repeat(32), visible = v === 1;
  const groups = [4, 8, 4, 5].map((layers, i) => {
    const width = i === 0 ? null : [2, 3, 4, 4][i], length = width ? 18 : null, quantity = width ? 2 : null;
    const names = Array.from({ length: layers }, (_, n) => n === 0 || n === layers - 1 ? "120g/㎡ · 黑色 · 防水PE布" : n % 2 ? "500g/㎡ · 太空棉（无胶棉）· 纯三维棉" : "500g/㎡ · 灰色 · 无纺布（拉力毡）");
    return { name: ["轻型防雨 · 本地合成验收", "防风保温重型棉被", "轻型防雨雪棉被", "重型防雨雪棉被"][i], width, length, quantity,
      area: width ? width * length * quantity : null, groupCents: width ? 180000 : null, perSqm: "8.95", perBed: width ? "900" : null, basisWidth: width || 2,
      layers: names, accessories: ["8cm自粘扣", "高强力丙纶轮胎线"],
      ...(visible ? { itemPrices: { layers: names.map((_, n) => ({ rate: n === layers - 1 ? 1.25 * (1 + .35 / (width || 2)) : 1.25,
        baseRate: 1.25, multiplier: n === layers - 1 ? 1 + .35 / (width || 2) : 1 })),
        accessories: [{ id: "hook", name: "8cm自粘扣", rate: .4, unit: "meter" }, { id: "thread", name: "高强力丙纶轮胎线", rate: .16, unit: "sqm" }] } } : {}) };
  });
  await store.accept(await makeEvent({ id, revision: 1, accessThrough: "2099-12-31", revokedAt: null, showItemPrices: visible,
    verifier: { hash: await digest([id, code]), lookup: await passcodeLookup(code) },
    proposal: { schemaVersion: 1, number: ALLOWED_NUMBERS[v], demo: true, confirmedAt: "2026-12-06T00:00:00Z", validThrough: "2099-12-31", groups,
      goodsCents: null, shippingCents: 0, taxCents: 0, totalCents: null, area: null, beds: null,
      terms: { shippingTerms: "运费待确认", taxTerms: "演示报价不含税", delivery: "验收通过后双方确认交期", finish: "包边按确认宽度计算", other: "本地合成数据，仅供页面测试，不能用于实际交易。" } } }));
}
store.close();
const child = spawn(process.execPath, [new URL("../server/proposal-publications/server.mjs", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")],
  { stdio: "inherit", env: { ...process.env, XYDF_PROPOSAL_PUSH_SECRET: "a".repeat(64), XYDF_PROPOSAL_DB: file,
    XYDF_PROPOSAL_PUSH_PORT: "8794", XYDF_CUSTOMER_VIEWER_REVISION: "081", XYDF_CUSTOMER_ORIGIN: "http://127.0.0.1:8794" } });
console.log("Local synthetic preview: http://127.0.0.1:8794/quote-test-073/");
child.on("exit", () => { for (const suffix of ["", "-wal", "-shm"]) if (existsSync(file + suffix)) unlinkSync(file + suffix); rmdirSync(dir); process.exit(0); });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill("SIGTERM"));
