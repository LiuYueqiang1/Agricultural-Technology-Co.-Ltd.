import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const source = resolve(process.env.XYDF_RENDER_SOURCE || fileURLToPath(new URL("../../wt-integration-073/", import.meta.url)));
const requireSource = createRequire(resolve(source, "package.json"));
const { build } = requireSource("esbuild");
const result = await build({ stdin: { contents: 'export * from "./lib/quote-proposal-document.ts"; export {partnerQuoteImagePages} from "./lib/partner-quote-document.ts";',
  resolveDir: source, loader: "ts" }, bundle: true, write: false, platform: "node", format: "esm", target: "es2022" });
const { proposalCSV, proposalQuoteDocument, partnerQuoteImagePages } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
const view = { publicationRevision: 1, expired: false, proposal: { schemaVersion: 1, demo: true, number: "BJ-1FD7575F60BAEF994F52-V1",
  confirmedAt: "2026-12-06T00:00:00Z", validThrough: "2026-12-08", goodsCents: null, shippingCents: 0, taxCents: 0, totalCents: null, area: null, beds: null,
  groups: [4, 8, 4, 5].map((count, index) => ({ name: "合成测试" + index, width: null, length: null, quantity: null, area: null, groupCents: null,
    perSqm: "8.95", perBed: null, basisWidth: 3, layers: Array.from({ length: count }, (_, n) => "材料规格核对 · " + index + "/" + n), accessories: ["8cm自粘扣", "高强力丙纶轮胎线"] })),
  terms: { shippingTerms: "运费另议", taxTerms: "税费另议", delivery: "交期双方确认", finish: "标准包边", other: "仅供本地测试" } } };
const hiddenCSV = proposalCSV(view), hiddenDoc = proposalQuoteDocument(view);
assert.ok(!hiddenCSV.split("\r\n")[0].includes("单价"));
assert.ok(hiddenDoc.groups.every(g => [...g.layers, ...g.extras].every(i => !i.price)));
assert.equal(hiddenDoc.groups[0].rate, "¥9.0"); assert.equal(hiddenDoc.summary.value, "按每㎡报价");
console.log("PASS 未授权的表格与图片模型无单价，空尺寸突出每㎡价，最终报价四舍五入1位");
const shown = structuredClone(view); shown.proposal.number = "BJ-1FD7575F60BAEF994F52-V2";
for (const g of shown.proposal.groups) g.itemPrices = { layers: g.layers.map((_, index) => ({ rate: index === g.layers.length - 1 ? 1.25 * (1 + .35 / 3) : 1.25,
  baseRate: 1.25, multiplier: index === g.layers.length - 1 ? 1 + .35 / 3 : 1 })),
  accessories: [{ id: "hook", name: "8cm自粘扣", rate: .4, unit: "meter" }, { id: "thread", name: "高强力丙纶轮胎线", rate: .16, unit: "sqm" }] };
const doc = proposalQuoteDocument(shown), csv = proposalCSV(shown);
assert.ok(csv.split("\r\n")[0].includes("单价")); assert.equal(doc.groups[0].layers[0].price, "¥1.25/㎡");
assert.ok(doc.groups.every(g => g.layers.at(-1).note.includes("包边系数"))); assert.equal(doc.groups[0].extras[0].price, "¥0.40/米");
console.log("PASS 授权单价与辅料进入当前结果和表格，底层包边说明独立保留完整精度");
const pages = partnerQuoteImagePages(doc, { measureText: text => ({ width: [...text].length * 14 }) });
const text = pages.flatMap(p => p.lines.map(l => l.text)).join("\n");
for (const g of doc.groups) for (const item of g.layers) assert.ok(text.includes(item.value) && text.includes(item.price));
assert.ok(pages.every(page => page.height <= 2000 && page.lines.every(line => line.y + line.height < page.height - 50)));
assert.ok(pages.flatMap(p => p.lines).filter(l => l.kind === "group").length >= 4);
console.log("PASS 多组图片分页无截断，每层用料与单价齐全，分组标题保留");
const unsafe = structuredClone(view); unsafe.proposal.groups[0].layers[0] = '=HYPERLINK("https://example.test")';
assert.ok(proposalCSV(unsafe).includes('"\'=HYPERLINK('));
console.log("PASS 表格文本处理公式注入；4项导出检查通过");
