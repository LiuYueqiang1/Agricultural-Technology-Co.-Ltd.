import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { calculateOrder, validOrder } from '../quote/assets/quote-engine.mjs';
import { makeQuoteSnapshot, QUOTE_FORMAT_VERSION } from '../quote/assets/quote-export.mjs';
import { publicCatalog } from './public-catalog.mjs';

export const MAX_BYTES = 2_000_000;
export class QuoteError extends Error {
  constructor(message, status = 422, code = 'INVALID_ORDER') { super(message); this.status = status; this.code = code; }
}
export const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'}});

export function verifyPublication(raw, headers, secret, now = Date.now()) {
  const stamp = headers.get('x-xydf-timestamp') || '', signature = headers.get('x-xydf-signature') || '';
  if (!secret || secret.length < 32 || !/^\d{13}$/.test(stamp) || Math.abs(now - Number(stamp)) > 300_000 || !/^[a-f0-9]{64}$/.test(signature)) throw new QuoteError('发布认证失败', 401, 'INVALID_SIGNATURE');
  const expected = createHmac('sha256', secret).update(stamp + '.' + raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw new QuoteError('发布认证失败', 401, 'INVALID_SIGNATURE');
  let input; try { input = JSON.parse(raw); } catch { throw new QuoteError('发布数据格式错误'); }
  if (input.schemaVersion !== 1 || input.company !== 'xydf' || !Number.isSafeInteger(input.sourceRevision) || input.sourceRevision < 0) throw new QuoteError('发布来源不正确');
  const catalog = publicCatalog(input.catalog), digest = createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
  return {schemaVersion:1, company:'xydf', sourceRevision:input.sourceRevision, catalog, digest, receivedAt:new Date(now).toISOString()};
}

export function nextPublication(previous, next) {
  if (previous && (next.sourceRevision < previous.sourceRevision || next.catalog.priceSource.version < previous.catalog.priceSource.version || (next.sourceRevision === previous.sourceRevision && next.digest !== previous.digest))) throw new QuoteError('官网已有较新的生效价格，未覆盖', 409, 'STALE_PUBLICATION');
  return next;
}

export function createQuoteHandler({readPublication, writePublication, secret, origin = 'https://xydf.com.cn'}) {
  return async request => {
    try {
      const path = new URL(request.url).pathname;
      if (request.method === 'GET' && path === '/api/quote-health') {
        const publication = await readPublication();
        return json({ok:true, priceReady:!!publication, version:publication?.catalog?.version || null});
      }
      if (request.method === 'POST' && path === '/api/quote-publish') {
        const raw = await request.text();
        if (Buffer.byteLength(raw) > MAX_BYTES) throw new QuoteError('发布数据过大', 413, 'BODY_TOO_LARGE');
        const incoming = verifyPublication(raw, request.headers, secret);
        const saved = await writePublication(incoming);
        return json({ok:true, version:saved.catalog.version, token:saved.catalog.priceSource.token});
      }
      if (!['/api/quote-catalog','/api/quote'].includes(path)) return json({error:'未找到接口'},404);
      if (request.method !== (path === '/api/quote-catalog' ? 'GET' : 'POST')) return json({error:'不支持的请求方式'},405);
      const url = new URL(request.url);
      if (url.searchParams.has('mode') && url.searchParams.get('mode') !== 'real') throw new QuoteError('官网只提供正式销售报价',422,'INVALID_MODE');
      if (request.method === 'POST' && request.headers.get('origin') && request.headers.get('origin') !== origin) throw new QuoteError('请求来源无效',403,'INVALID_ORIGIN');
      const publication = await readPublication();
      if (!publication) throw new QuoteError('正式销售价格尚未同步，请联系厂家或稍后重试。',503,'PRICE_UNAVAILABLE');
      const catalog = publicCatalog(publication.catalog);
      if (path === '/api/quote-catalog') return json({catalog});
      const raw = await request.text();
      if (Buffer.byteLength(raw) > MAX_BYTES) throw new QuoteError('配置过大，请分单核价。',413,'ORDER_TOO_LARGE');
      let input; try { input = JSON.parse(raw); } catch { throw new QuoteError('配置格式不正确，请重新核对。'); }
      if (input.expectedPriceVersion !== catalog.priceSource.token) return json({error:'生效销售价格已更新，请刷新价格并重新核对。',code:'PRICE_CHANGED',catalog},409);
      if (input.quoteFormatVersion !== QUOTE_FORMAT_VERSION) throw new QuoteError('报价页面已更新，请刷新页面再预览、导出。',409,'QUOTE_PAGE_UPDATED');
      let order; try { order = validOrder(input.order, catalog); } catch(error) { throw new QuoteError(error.message); }
      if (order.items.reduce((sum,item) => sum + item.configuration.layers.length,0) > 10000) throw new QuoteError('整单材料层数过多，请拆分订单。',413,'ORDER_TOO_LARGE');
      const quote = makeQuoteSnapshot(calculateOrder(order,catalog),catalog,new Date(),{phone:'15305365338',quoteUrl:origin+'/quote/',logo:'/quote/assets/brand/logo.svg'});
      return json({quote:{...quote,priceSource:catalog.priceSource,verifiedBy:'server'}});
    } catch(error) {
      if (error instanceof QuoteError) return json({error:error.message,code:error.code},error.status);
      return json({error:'暂时无法核对生效价格，请稍后重试。',code:'PRICE_UNAVAILABLE'},503);
    }
  };
}
