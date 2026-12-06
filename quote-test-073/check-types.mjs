import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const source = resolve(process.env.XYDF_RENDER_SOURCE || fileURLToPath(new URL("../../wt-integration-073/", import.meta.url)));
const requireSource = createRequire(resolve(source, "package.json"));
const ts = requireSource("typescript");
const options = { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], jsx: ts.JsxEmit.ReactJSX, allowJs: true, checkJs: false,
  strict: true, noEmit: true, skipLibCheck: true, esModuleInterop: true, allowImportingTsExtensions: true,
  typeRoots: [resolve(source, "node_modules/@types")], types: ["react", "react-dom"],
  paths: { "@management/*": [source.replaceAll("\\", "/") + "/*"], "react": [resolve(source, "node_modules/@types/react")],
    "react/jsx-runtime": [resolve(source, "node_modules/@types/react/jsx-runtime.d.ts")], "react-dom/client": [resolve(source, "node_modules/@types/react-dom/client.d.ts")] } };
const program = ts.createProgram([fileURLToPath(new URL("./src/entry.tsx", import.meta.url))], options);
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length) { console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, { getCurrentDirectory: () => process.cwd(), getCanonicalFileName: p => p, getNewLine: () => "\n" })); process.exitCode = 1; }
else console.log("081 viewer TypeScript check passed.");
