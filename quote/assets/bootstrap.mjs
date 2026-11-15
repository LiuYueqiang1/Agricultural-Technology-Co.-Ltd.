const panel = document.getElementById('quote-startup');
const status = document.getElementById('quote-startup-status');
const retry = document.getElementById('quote-startup-retry');
let loading = false;
async function start() {
  if (loading) return;
  loading = true; retry.hidden = true;
  status.textContent = '正在读取厂家当前生效的销售价格…';
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(),15000);
  try {
    const response = await fetch('/api/quote-catalog',{cache:'no-store',credentials:'same-origin',signal:controller.signal});
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('暂时无法读取价格，请稍后重试或联系厂家。');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '暂时无法读取生效价格。');
    const catalog = data.catalog;
    if (catalog?.demoMode !== false || catalog?.priceSource?.mode !== 'real' || catalog?.priceSource?.hasActive !== true) throw new Error('正式价格尚待核对，请联系厂家。');
    window.PUBLIC_QUOTES = catalog;
    window.QUOTE_BACKEND = {mode:'real',catalogUrl:'/api/quote-catalog',quoteUrl:'/api/quote'};
    window.QUOTE_LIVE_URL = 'https://xydf.com.cn/quote/';
    await import('./selector.js?v=20261115-01');
    document.getElementById('quote-workspace').hidden = false;
    document.querySelector('.mobile-quote-bar').hidden = false;
    panel.hidden = true;
  } catch(error) {
    status.textContent = error.name === 'AbortError' ? '读取价格超时，请重试或电话咨询厂家。' : error.message;
    retry.hidden = false;
  } finally { clearTimeout(timeout); loading = false; }
}
retry.addEventListener('click',start);
start();
