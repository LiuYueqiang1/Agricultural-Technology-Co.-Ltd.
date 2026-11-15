import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createQuoteHandler, verifyPublication, nextPublication } from '../quote-service.mjs';
import { publicCatalog } from '../public-catalog.mjs';

// Synthetic test prices, unrelated to the company's runtime price book.
const secret = 'test-only-signing-key-that-is-never-used-in-production';
const fixture = (version=1) => ({schemaVersion:1,company:'Test company',version:`正式-V${version}`,demoMode:false,updatedAt:'2026-11-15T00:00:00.000Z',catalogRevision:21,catalogPatch:22,specifications:{widths:[2,3],minLength:2,maxLength:20},materials:[{id:'pe120',name:'Test fabric',positions:['outer'],category:'fabric',gsm:120,gsmOptions:[120],gsmConfirmed:true,colors:['黑色'],defaultColor:'黑色',unit:'sqm',price:null,priceIsDemo:false,variantQuotes:[{spec:120,color:'黑色',price:2,unit:'sqm',gsm:120,gsmConfirmed:true,enabled:true,available:true}]}],accessories:[],accessoryGroups:[],processing:{kind:'weight-tiers',unit:'sqm',price:1,heavyPrice:2,confirmed:true,heavyConfirmed:true,thresholds:{space:1200,recycled:800,other:1000},epeWeight:'excluded'},terms:{tax:'待确认',shipping:'另行确认',validity:'以双方确认为准'},priceSource:{schemaVersion:1,kind:'managed-active',mode:'real',version,activatedAt:`2026-11-15T00:00:0${version}.000Z`,token:`real:${version}:test:catalog-21:options-22`,hasActive:true,label:'test'}});
const order = () => ({schemaVersion:2,activeItemId:'one',items:[{id:'one',name:'测试配置',configuration:{schemaVersion:1,width:2,length:10,quantity:3,layers:[{id:'top',materialId:'pe120'},{id:'bottom',materialId:'pe120'}],accessories:[],accessoryChoices:{},accessoryUsages:{}}}]});
const publication = (catalog=fixture(),sourceRevision=1) => ({schemaVersion:1,company:'xydf',sourceRevision,catalog});
const signed = input => {const body=JSON.stringify(input),stamp=String(Date.now());return new Request('https://xydf.com.cn/api/quote-publish',{method:'POST',headers:{'X-XYDF-Timestamp':stamp,'X-XYDF-Signature':createHmac('sha256',secret).update(stamp+'.'+body).digest('hex')},body});};
const postQuote = (catalog,extra={},origin='https://xydf.com.cn') => new Request('https://xydf.com.cn/api/quote',{method:'POST',headers:{Origin:origin},body:JSON.stringify({order:order(),expectedPriceVersion:catalog.priceSource.token,quoteFormatVersion:23,...extra})});
function setup() {let current=null;return {handler:createQuoteHandler({secret,readPublication:async()=>current,writePublication:async next=>(current=nextPublication(current,next))}),get:()=>current};}

test('formal catalog rejects demos and strips internal and retired prices',()=>{
  assert.throws(()=>publicCatalog({...fixture(),demoMode:true}));
  const catalog=fixture();catalog.draft={price:0};catalog.actor='private-user';catalog.materials[0].variantQuotes[0].note='private note';catalog.retiredMaterials={old:{id:'old',price:999,demoScaling:{base:1},variantQuotes:[{price:999}]}};
  const clean=publicCatalog(catalog),serialized=JSON.stringify(clean);
  assert.ok(!serialized.includes('private'));assert.ok(!serialized.includes('draft'));assert.ok(!serialized.includes('999'));assert.equal(clean.retiredMaterials.old.price,null);
});
test('missing publication returns 503 instead of a demo or zero',async()=>{
  const {handler}=setup(),response=await handler(new Request('https://xydf.com.cn/api/quote-catalog'));
  assert.equal(response.status,503);assert.equal((await response.json()).code,'PRICE_UNAVAILABLE');
});
test('unsigned and altered publication requests are denied',async()=>{
  const {handler}=setup();assert.equal((await handler(new Request('https://xydf.com.cn/api/quote-publish',{method:'POST',body:'{}'}))).status,401);
  const request=signed(publication()),headers=request.headers;assert.throws(()=>verifyPublication('{}',headers,secret));
  assert.throws(()=>verifyPublication(JSON.stringify(publication()),headers,secret,Date.now()+400000));
});
test('only signed real prices publish and responses are never cached',async()=>{
  const {handler}=setup();assert.equal((await handler(signed(publication()))).status,200);
  const response=await handler(new Request('https://xydf.com.cn/api/quote-catalog'));assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal((await response.json()).catalog.demoMode,false);
  assert.equal((await handler(new Request('https://xydf.com.cn/api/quote-catalog?mode=demo'))).status,422);
});
test('service recomputes prices and ignores forged client totals',async()=>{
  const catalog=fixture(),{handler}=setup();await handler(signed(publication(catalog)));
  const forged=order();forged.items[0].configuration.layers[0].price=0;forged.items[0].configuration.processing=0;
  const response=await handler(postQuote(catalog,{order:forged,total:0,catalog:{materials:[]}}));assert.equal(response.status,200);
  const {quote}=await response.json();assert.equal(quote.total,300);assert.equal(quote.verifiedBy,'server');assert.equal(quote.totalArea,60);
});
test('new publication rejects old exports; older publisher cannot roll back',async()=>{
  const {handler,get}=setup();await handler(signed(publication()));await handler(signed(publication(fixture(2),2)));
  const old=await handler(postQuote(fixture()));assert.equal(old.status,409);assert.equal((await old.json()).code,'PRICE_CHANGED');
  assert.equal((await handler(signed(publication()))).status,409);assert.equal(get().catalog.priceSource.version,2);
});
test('origins, invalid layouts, excessive bodies and obsolete formats fail',async()=>{
  const catalog=fixture(),{handler}=setup();await handler(signed(publication()));
  assert.equal((await handler(postQuote(catalog,{},'https://untrusted.test'))).status,403);
  const wrong=order();wrong.items[0].configuration.layers[0].materialId='missing';assert.equal((await handler(postQuote(catalog,{order:wrong}))).status,422);
  assert.equal((await handler(postQuote(catalog,{quoteFormatVersion:22}))).status,409);
  assert.equal((await handler(new Request('https://xydf.com.cn/api/quote',{method:'POST',body:'x'.repeat(2000001)}))).status,413);
});
test('missing exact active price keeps quote incomplete',async()=>{
  const catalog=fixture();catalog.materials[0].variantQuotes[0].price=null;catalog.materials[0].variantQuotes[0].available=false;
  const {handler}=setup();await handler(signed(publication(catalog)));
  const response=await handler(postQuote(catalog)),{quote}=await response.json();assert.equal(response.status,200);assert.equal(quote.total,null);assert.equal(quote.complete,false);
});
test('runtime read failure cannot use cached or demo prices',async()=>{
  const handler=createQuoteHandler({secret,readPublication:async()=>{throw new Error('storage offline');},writePublication:async value=>value});
  assert.equal((await handler(postQuote(fixture()))).status,503);
});
