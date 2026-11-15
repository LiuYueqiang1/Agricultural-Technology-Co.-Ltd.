import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createQuoteHandler, nextPublication, MAX_BYTES } from './quote-service.mjs';

const file = process.env.XYDF_CATALOG_FILE || '/var/lib/xydf-quote/catalog.json';
const secret = process.env.XYDF_WEBSITE_SYNC_SECRET;
if (!secret || secret.length < 32) throw new Error('XYDF_WEBSITE_SYNC_SECRET is required');
const readPublication = async () => {
  try { return JSON.parse(await readFile(file,'utf8')); }
  catch(error) { if (error.code === 'ENOENT') return null; throw error; }
};
let writes = Promise.resolve();
const writePublication = next => {
  const operation = writes.then(async () => {
    const accepted = nextPublication(await readPublication(),next);
    await mkdir(dirname(file),{recursive:true,mode:0o700});
    await writeFile(file+'.next',JSON.stringify(accepted),{mode:0o600});
    await rename(file+'.next',file);
    return accepted;
  });
  writes = operation.catch(() => {});
  return operation;
};
const handler = createQuoteHandler({readPublication,writePublication,secret});
const server = createServer(async (req,res) => {
  try {
    if (Number(req.headers['content-length']) > MAX_BYTES) { res.writeHead(413,{'Content-Type':'application/json','Cache-Control':'no-store'}); res.end('{"error":"请求数据过大","code":"BODY_TOO_LARGE"}'); return; }
    const chunks = []; let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > MAX_BYTES) { res.writeHead(413,{'Content-Type':'application/json','Cache-Control':'no-store'}); res.end('{"error":"请求数据过大","code":"BODY_TOO_LARGE"}'); return; }
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const request = new Request('https://xydf.com.cn'+req.url,{method:req.method,headers:req.headers,...(body.length?{body}: {})});
    const result = await handler(request);
    res.writeHead(result.status,Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch { res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"error":"核价服务暂不可用","code":"PRICE_UNAVAILABLE"}'); }
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.maxRequestsPerSocket = 100;
server.listen(Number(process.env.XYDF_QUOTE_PORT || 8787),'127.0.0.1',()=>console.log('XYDF quote service ready'));
for (const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>server.close(()=>process.exit(0)));
