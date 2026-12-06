import { createRequire } from "node:module";
import { mkdir, writeFile, readdir, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, basename } from "node:path";
import { execFileSync } from "node:child_process";

// Reuse the reviewed public renderers; no private backend or customer data is bundled.
const source = resolve(process.env.XYDF_RENDER_SOURCE || fileURLToPath(new URL("../../wt-integration-073/", import.meta.url)));
const requireSource = createRequire(resolve(source, "package.json"));
const { build } = requireSource("esbuild");
const folder = fileURLToPath(new URL("../server/proposal-publications/public/", import.meta.url));
const assets = resolve(folder, "assets");
await mkdir(assets, { recursive: true });
const result = await build({ entryPoints: [fileURLToPath(new URL("./src/entry.tsx", import.meta.url))],
  outdir: assets, entryNames: "viewer-[hash]", assetNames: "asset-[hash]", bundle: true, minify: true,
  format: "esm", platform: "browser", target: "es2020", jsx: "automatic", metafile: true, publicPath: "/quote-test-073/assets",
  define: { "process.env.NODE_ENV": '"production"' }, nodePaths: [resolve(source, "node_modules")],
  plugins: [{ name: "reviewed-renderers", setup(b) {
    b.onResolve({ filter: /^@management\// }, args => ({ path: resolve(source, args.path.slice("@management/".length)) }));
    // Unused workspace hero CSS is removed from this standalone viewer.
    b.onResolve({ filter: /^\/official\// }, () => ({ path: "data:,", external: true }));
  } }],
});
const outputs = Object.keys(result.metafile.outputs).map(p => resolve(p));
const js = outputs.find(p => p.endsWith(".js")), css = outputs.find(p => p.endsWith(".css"));
if (!js || !css) throw new Error("Missing viewer outputs");
for (const name of await readdir(assets)) if (/^viewer-[a-zA-Z0-9_-]+\.(js|css)$/.test(name) && !outputs.includes(resolve(assets, name))) await unlink(resolve(assets, name));
await writeFile(resolve(folder, "index.html"), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><title>鑫源鼎丰 · 客户专属方案</title><link rel="stylesheet" href="/quote-test-073/assets/${basename(css)}"></head><body><div id="app"></div><noscript>请启用浏览器JavaScript后输入口令查看方案。</noscript><script type="module" src="/quote-test-073/assets/${basename(js)}"></script></body></html>`);
const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim();
await writeFile(resolve(folder, "build-source.json"), JSON.stringify({ revision: "081", rendererCommit: sourceCommit,
  rendererFiles: ["app/customer-proposal/partner-review.tsx", "app/quote-image-downloads.tsx", "lib/quote-proposal-document.ts", "lib/partner-quote-document.ts", "lib/quote-downloads.ts"],
  assets: outputs.map(p => basename(p)) }, null, 2) + "\n");
console.log("081 customer viewer built; reviewed renderer source " + sourceCommit + "; no publication data included.");
