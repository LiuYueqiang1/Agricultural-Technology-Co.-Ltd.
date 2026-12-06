import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import PartnerReview from "@management/app/customer-proposal/partner-review.tsx";
import QuoteImageDownloads from "@management/app/quote-image-downloads.tsx";
import { proposalCSV, proposalImages, proposalQuoteDocument } from "@management/lib/quote-proposal-document.ts";
import { downloadQuoteFiles, type QuoteDownloadFile } from "@management/lib/quote-downloads.ts";
import type { ProposalView } from "@management/lib/quote-proposal-types.ts";
import "@management/app/quote-proposal.css";
import "@management/app/customer-proposal/partner-workspace.css";
import "./viewer.css";

type WebsiteView = ProposalView & { publicationRevision: number };
const endpoint = "/quote-test-073/api/customer-proposal";
const suppliedKey = new URL(location.href).searchParams.get("key");
const linkKey = suppliedKey && /^[a-f0-9]{32}$/.test(suppliedKey) ? suppliedKey : undefined;
const fingerprint = (view: WebsiteView) => view.proposal.number + ":" + view.publicationRevision + ":" + view.expired;

function WebsiteProposal() {
  const [code, setCode] = useState("");
  const [view, setView] = useState<WebsiteView | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState("");
  const [images, setImages] = useState<QuoteDownloadFile[]>([]);
  const state = useRef({ epoch: 0, passcode: "", view: null as WebsiteView | null, pending: false, abort: null as AbortController | null });

  const clear = useCallback((keepCode = false) => {
    const s = state.current; s.epoch++; s.abort?.abort(); s.abort = null; s.pending = false;
    s.view = null; if (!keepCode) s.passcode = "";
    setView(null); setImages([]); setBusy(false); setExporting(false); setCode("");
  }, []);

  const verify = useCallback(async (passcode: string, signal: AbortSignal): Promise<WebsiteView> => {
    const timeout = new AbortController();
    const abort = () => timeout.abort(); signal.addEventListener("abort", abort, { once: true });
    const timer = window.setTimeout(abort, 12000);
    try {
      const response = await fetch(endpoint, { method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode, ...(linkKey ? { key: linkKey } : {}) }), signal: timeout.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(response.status === 403 ? "口令有误或访问已截止，请向厂家核对。" : "暂时无法核验方案，请稍后重新输入口令。");
      if (!data?.proposal || data.proposal.demo !== true || !Number.isInteger(data.publicationRevision)) throw new Error("暂时无法核验方案，请稍后重新输入口令。");
      return data;
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(error instanceof Error && error.message.includes("口令有误") ? error.message : "暂时无法核验方案，请稍后重新输入口令。");
    } finally { window.clearTimeout(timer); signal.removeEventListener("abort", abort); }
  }, []);

  const run = useCallback(async (format?: "image" | "csv", enteredCode?: string) => {
    const s = state.current;
    if (s.pending) return;
    const passcode = enteredCode ?? s.passcode;
    if (!passcode) return;
    const epoch = ++s.epoch, controller = new AbortController();
    s.pending = true; s.abort = controller; s.passcode = passcode;
    const current = () => state.current.epoch === epoch && !controller.signal.aborted;
    setBusy(true); setExporting(!!format); setMessage(format ? "正在重新核验方案并准备导出…" : "正在核验口令与方案…");
    if (format) setImages([]);
    try {
      const fresh = await verify(passcode, controller.signal);
      if (!current()) return;
      if (s.view && fingerprint(s.view) !== fingerprint(fresh)) setImages([]);
      s.view = fresh; setView(fresh); setCode("");
      if (!format) { setMessage(""); return; }
      const files = format === "image" ? await proposalImages(fresh) : [{ name: fresh.proposal.number + ".csv", blob: new Blob([proposalCSV(fresh)], { type: "text/csv;charset=utf-8" }) }];
      if (!current()) return;
      // Canvas can take time on phones. Recheck after rendering as well, and discard
      // the files if permission, passcode or publication state changed in the meantime.
      const latest = await verify(passcode, controller.signal);
      if (!current()) return;
      if (fingerprint(latest) !== fingerprint(fresh)) {
        s.view = latest; setView(latest); setImages([]);
        setMessage("方案或授权已更新，请核对当前结果后重新导出。"); return;
      }
      if (format === "image") setImages(files);
      const count = await downloadQuoteFiles(files, current);
      if (!current()) return;
      setMessage(format === "image" ? `已生成${count}张报价图片；若未自动保存，可在下方逐张查看、长按保存。` : "表格已生成，已发起下载。");
    } catch (error) {
      if (!current()) return;
      clear();
      setMessage(error instanceof Error ? error.message : "暂时无法核验方案，请重新输入口令。");
    } finally {
      if (current()) { s.pending = false; s.abort = null; setBusy(false); setExporting(false); }
    }
  }, [clear, verify]);

  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === "hidden") { clear(true); setMessage(""); }
      else if (state.current.passcode) void run();
    };
    const focus = () => { if (document.visibilityState === "visible" && state.current.passcode) void run(); };
    const timer = window.setInterval(focus, 60000);
    document.addEventListener("visibilitychange", visible); window.addEventListener("focus", focus);
    const pagehide = () => { clear(true); setMessage(""); };
    window.addEventListener("pagehide", pagehide); window.addEventListener("pageshow", focus);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", focus);
      window.removeEventListener("pagehide", pagehide); window.removeEventListener("pageshow", focus);
      state.current.epoch++; state.current.abort?.abort(); state.current.passcode = ""; };
  }, [clear, run]);

  const submit = (event: FormEvent) => { event.preventDefault(); void run(undefined, code); };
  return <main className="proposal-shell website-proposal">
    <header className="proposal-banner">
      <span className="website-brand">鑫源鼎丰 · 保温棉被定制</span>
      <h1>客户专属方案</h1>
      <p>逐层核对用料，查看厂家确认的报价与成交条件。</p>
      <span className="website-demo">070演示验收 · 仅供流程测试</span>
    </header>
    {!view ? <section className="proposal-card proposal-unlock">
      <h2>输入独立口令</h2><p>使用厂家提供的口令查看对应方案。</p>
      <form onSubmit={submit}>
        <label htmlFor="proposal-passcode">方案口令</label>
        <input id="proposal-passcode" type="password" value={code} onChange={e => setCode(e.target.value)}
          autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={64} placeholder="请输入厂家提供的独立口令" disabled={busy} required />
        <button className="proposal-primary" type="submit" disabled={busy || !code.trim()}>{busy ? "正在核验…" : "查看我的方案"}</button>
      </form>
    </section> : <>
      <nav className="website-toolbar" aria-label="方案操作"><span className="proposal-number">{view.proposal.number}</span>
        <button type="button" onClick={() => { clear(); setMessage(""); }}>退出方案</button></nav>
      {view.expired && <p className="proposal-warning">报价已过有效期，请联系厂家重新核价；历史方案仍可查看。</p>}
      <div className="proposal-confirmed-result"><PartnerReview doc={proposalQuoteDocument(view)} exporting={busy} onDownload={format => void run(format)} /></div>
      <QuoteImageDownloads files={images} busy={exporting} onClose={() => setImages([])} />
    </>}
    <p className="website-status" role="status" aria-live="polite">{message}</p>
    <footer className="website-footer">鑫源鼎丰农业科技 · 请以厂家确认方案为准</footer>
  </main>;
}
createRoot(document.getElementById("app")!).render(<WebsiteProposal />);
