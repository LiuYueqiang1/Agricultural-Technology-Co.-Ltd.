import {calculate,units,validConfiguration,unitPricePerSqm,resizeLayers,MAX_LAYERS,specificationRules,resolveMaterial,layerPosition,materialAllowed,layerPlacementIssues,editLayers,materialGsmValues,chooseAccessory,calculateOrder,validOrder,cloneConfiguration,MAX_ORDER_ITEMS} from './quote-engine.mjs';
import {makeQuoteSnapshot,quoteTableHTML,quoteTableRows,quoteCSV,quoteImageFile,quotePriceFormula,quoteFormulaRate,quoteOrderSummary,QUOTE_FORMAT_VERSION} from './quote-export.mjs';
import {installAutomaticPrices} from './automatic-prices.mjs?v=20261115-02';

let catalog=window.PUBLIC_QUOTES;
const priceBackend=window.QUOTE_BACKEND||null;
const rules=specificationRules(catalog);
const PAGE_SIZE=8;
const STORAGE_KEY='xinyuan-public-order-v2';
const LEGACY_STORAGE_KEY='xinyuan-public-config-v1';
const id=()=>crypto.randomUUID();
const defaults=()=>{const epe=catalog.materials.find(m=>m.id==='epe3'),core=epe&&epe.selectable!==false&&(!epe.thicknessOptions||epe.thicknessOptions.length)?'epe3':catalog.materials.some(m=>m.id==='pillowCotton')?'pillowCotton':'cotton500';return ['pe120','cotton500',core,'nonwoven400'].map(materialId=>({id:id(),materialId}));};
const makeConfiguration=(overrides={})=>({schemaVersion:1,width:2,length:18,quantity:10,layers:defaults(),accessories:['hook5','threadStrong'],accessoryChoices:{hook:'hook5',thread:'threadStrong'},accessoryUsages:{},...overrides});
const firstItem={id:id(),name:'配置1',configuration:makeConfiguration()};
let order={schemaVersion:2,items:[firstItem],activeItemId:firstItem.id};
let config=firstItem.configuration;
let orderResult=calculateOrder(order,catalog),result=orderResult.rows[0].result,toastTimer,layerPage=0,pickerLayerId=null,pickerCategory='',dialogAction=null;
let reviewedQuote=null,reviewedOrder=null,exportBusy=false,reviewBusy=false,refreshBusy=false,copyBusy=false,reviewRequest=0;
let priceStale=false,lastPriceError='',lastPriceCheckedAt=new Date();
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=value=>typeof value!=='number'||!Number.isFinite(value)?'待确认':'¥'+new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
const rateMoney=value=>typeof value!=='number'||!Number.isFinite(value)?'待确认':'¥'+new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:6}).format(value);
const num=value=>typeof value!=='number'||!Number.isFinite(value)?'待确认':new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6}).format(value);
const materialById=materialId=>catalog.materials.find(m=>m.id===(catalog.materialAliases?.[materialId]||materialId))||catalog.retiredMaterials?.[materialId];
const fallbackMaterial={name:'材料待确认',color:'#d8d2c3',category:'待确认',description:'请重新选择材料'};
const newLayerMaterial=()=>$('#new-layer-material').value||'cotton500';

function renderPriceSource(){
  const source=catalog.priceSource,managed=source?.kind==='managed-active';
  $('#accessory-billing-hint').textContent=catalog.accessories.some(a=>a.id.startsWith('thread')&&a.unit==='sqm')?'自粘扣按长度×床数计费；线按成品面积（长×宽×床数）计费。自粘扣默认5cm，线默认高强力丙纶轮胎线；两项默认勾选。':'自粘扣和线均按成品长度×床数计费；自粘扣默认5cm，线默认高强力丙纶轮胎线；两项默认勾选。';
  $('#processing-rule-hint').textContent=catalog.processing.kind==='weight-tiers'?catalog.processing.note:'加工费按当前生效版本所示单位计收，具体工艺另行确认。';
  const liveUrl=window.QUOTE_LIVE_URL||window.PUBLIC_BRAND?.quoteUrl;
  const modeName=catalog.demoMode?'演示':'正式';
  $('#price-source-title').textContent=priceBackend?`${modeName}区联网报价 · ${catalog.version}`:managed?`${modeName}区离线价格副本 · ${catalog.version}`:'离线演示价格';
  const at=source?.activatedAt?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(source.activatedAt)):'';
  const checkedAt=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(lastPriceCheckedAt);
  const normal=managed&&!source.hasActive?'尚无已生效价格，请先到管理台填写并核对生效。':priceBackend?`已自动读取生效价格 · 最近检查 ${checkedAt}（北京时间）${at?' · 生效于'+at:''}。返回页面时自动检查，草稿不参与报价；预览及导出前会重新核价。`:managed?`此文件使用下载时的价格${at?'（'+at+'）':''}，不会自动更新；需要最新价格请打开联网报价。`:'本文件的演示价格仅供体验；使用后台已生效价格，请打开联网报价。';
  $('#price-source-status').textContent=refreshBusy?'正在自动检查最新生效价格…':lastPriceError||normal;
  $('#refresh-active-prices').hidden=!priceBackend||!lastPriceError;$('#refresh-active-prices').disabled=refreshBusy||reviewBusy||exportBusy;
  $('#refresh-active-prices').textContent='重新获取价格';
  $('#download-active-preview').hidden=true;
  $('#back-management').hidden=true;
  $('#open-live-quote').hidden=!!priceBackend||!liveUrl;if(liveUrl)$('#open-live-quote').href=liveUrl;
  const labels={'mode':catalog.demoMode?'演示价格 · 非正式报价':'生效销售价 · 待核对确认','order-total':catalog.demoMode?'整单演示总价':'整单参考总价','order-summary':catalog.demoMode?'整单合计 · 演示':'整单合计','footer':catalog.demoMode?'演示销售报价 · 待核对后确认':'生效销售报价 · 以双方确认为准','detail':catalog.demoMode?'逐项核对 · 演示报价':'逐项核对 · 生效销售价'};
  document.querySelectorAll('[data-quote-label]').forEach(el=>el.textContent=labels[el.dataset.quoteLabel]||'');
  if(managed)$('#price-mode-notice').textContent=`${catalog.demoMode?'当前为后台演示数据，所有金额均非正式售价。':'当前读取后台已核对生效的对外销售价格。'}按所选材料、规格和颜色匹配单价；未定价或停用的规格不按零计算，也不使用其他规格推算。拼接、损耗、工艺、税费、运费和交期仍待双方确认。`;
}
async function priceRequest(url,options={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
    const response=await fetch(url,{...options,cache:'no-store',credentials:'same-origin',signal:controller.signal});
    if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('暂时无法读取生效价格，请稍后重试或联系厂家。');
    const data=await response.json();
    if(!response.ok){const error=new Error(data.error||'核价服务暂不可用，请重试。');error.code=data.code;throw error;}
    return data;
  }catch(error){if(error.name==='AbortError')throw new Error('后台核价超时，请重试。未改用离线价格导出。');throw error;}
  finally{clearTimeout(timer);}
}
async function verifiedQuote(snapshotOrder){
  const data=await priceRequest(priceBackend.quoteUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({order:snapshotOrder,expectedPriceVersion:catalog.priceSource?.token,quoteFormatVersion:QUOTE_FORMAT_VERSION})});
  if(!data.quote||data.quote.verifiedBy!=='server'||data.quote.priceSource?.token!==catalog.priceSource?.token)throw new Error('后台核价版本不一致，请刷新价格后重新核对。');
  return data.quote;
}
async function refreshActivePrices({automatic=false}={}){
  if(!priceBackend||refreshBusy||reviewBusy||exportBusy||copyBusy)return;
  refreshBusy=true;lastPriceError='';renderPriceSource();
  try{
    const data=await priceRequest(priceBackend.catalogUrl),next=data.catalog;
    if(next?.priceSource?.kind!=='managed-active'||next.priceSource.mode!==priceBackend.mode||!Array.isArray(next.materials)||!Array.isArray(next.accessories)||!next.processing)throw new Error('价格数据不兼容，请联系维护。');
    const previous=catalog.priceSource?.token;catalog=next;priceStale=false;lastPriceError='';lastPriceCheckedAt=new Date();
    if(previous!==next.priceSource.token){renderNewLayerOptions();update(true);renderAccessories();notify('已更新为'+catalog.version+'，原配置保留，请重新核对金额。');}
    else if(!automatic)notify('已核对，当前仍为'+catalog.version);
  }catch(error){priceStale=true;lastPriceError=error.message;if(!automatic)notify(error.message);}
  finally{refreshBusy=false;renderPriceSource();}
}
$('#refresh-active-prices').addEventListener('click',()=>refreshActivePrices());

function activeItem(){return order.items.find(item=>item.id===order.activeItemId)||order.items[0];}
function syncActiveItem(){activeItem().configuration=config;}
function nextItemName(){const names=new Set(order.items.map(item=>item.name));let n=1;while(names.has(`配置${n}`))n++;return `配置${n}`;}
function renderOrderManager(){
  const current=activeItem();
  $('#order-count').textContent=`本单${order.items.length}组配置`;
  $('#order-grand-total').textContent=orderResult.total===null?'待完善':money(orderResult.total);
  $('#order-stats').textContent=`共 ${num(orderResult.totalQuantity)} 床 · ${num(orderResult.totalArea)} ㎡`;
  $('#order-status').textContent=orderResult.completeCount===order.items.length?(catalog.demoMode?'所有配置均已按当前演示报价汇总':'所有配置均已按所示生效价格汇总，导出前将再次核价'):`已完成${orderResult.completeCount}/${order.items.length}组，请完善待填项后再核对整单总价`;
  $('#order-processing-note').hidden=catalog.processing.unit!=='order';
  $('#order-item-list').innerHTML=orderResult.rows.map(row=>{
    const c=row.item.configuration,active=row.item.id===current.id;
    const size=row.result.totalArea===null?'尺寸或床数待填写':`${num(c.length)}米 × ${num(c.width)}米 · ${num(c.quantity)}床`;
    return `<article class="order-config-card ${active?'active':''} ${row.result.total===null?'pending':''}"><button type="button" data-order-item="${row.item.id}" aria-label="编辑${esc(row.name)}" aria-pressed="${active}"><div><strong>${esc(row.name)}</strong><span>${active?'正在编辑':row.result.total===null?'待完善':'点击编辑'}</span></div><p>${size}</p><small>${c.layers.length}层材料 · ${num(row.result.totalArea)}㎡</small><b>${money(row.result.total)}</b></button></article>`;
  }).join('');
  if(document.activeElement!==$('#order-item-name'))$('#order-item-name').value=current.name;
  $('#active-config-caption').textContent=`正在编辑：${current.name||'未命名配置'}。下方尺寸、用料和辅料只影响这一组。`;
  $('#add-order-item').disabled=order.items.length>=MAX_ORDER_ITEMS;
  $('#duplicate-order-item').disabled=order.items.length>=MAX_ORDER_ITEMS;
  $('#remove-order-item').disabled=order.items.length<=1;
  $('#side-order-summary').hidden=order.items.length<=1;
  $('#side-order-total').textContent=orderResult.total===null?'待完善':money(orderResult.total);
  $('#side-order-count').textContent=`${order.items.length}组配置，共${num(orderResult.totalQuantity)}床`;
  $('#mobile-total').textContent=orderResult.total===null?'待完善':money(orderResult.total);
}
function selectOrderItem(itemId){
  syncActiveItem();const item=order.items.find(row=>row.id===itemId);if(!item)return;
  order.activeItemId=item.id;config=item.configuration;layerPage=0;
  for(const key of ['length','width','quantity'])$('#'+key).value=config[key]??'';
  $('#order-item-name').value=item.name;
  update(true);renderAccessories();
}

function notify(message){
  $('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('#toast').hidden=true,3600);
}
function showDialog(title,body,actionText='继续选料',action=null){
  dialogAction=action;
  $('#detail-title').textContent=title;$('#detail-content').innerHTML=body;
  $('#confirm-dialog').textContent=actionText;
  if(!$('#detail-dialog').open)$('#detail-dialog').showModal();
}
function layerDetail(layerId){
  const row=result.layerRows.find(r=>r.layer.id===layerId);
  if(!row?.material)return;
  const m=row.material;
  showDialog(`第${row.index+1}层 · ${m.name}`,`
    <p class="detail-intro">${catalog.demoMode?'以下金额均为演示销售报价，非正式报价。':'以下为当前销售报价，最终以双方确认为准。'}每一层按成品覆盖面积试算。</p>
    <dl><div><dt>材料规格</dt><dd>${esc(m.name)}</dd></div>
    <div><dt>原计价单位销售价</dt><dd>${rateMoney(m.price)} ${m.price!==null?esc(units[m.unit]||''):''}</dd></div>
    <div><dt>换算后每平方米</dt><dd>${rateMoney(row.rate)}${row.rate!==null?' /㎡':''}</dd></div>
    <div><dt>本组总面积</dt><dd>${num(result.totalArea)}${result.totalArea!==null?' ㎡':''}</dd></div>
    <div><dt>本层本组金额</dt><dd>${money(row.amount)}</dd></div></dl>
    <div class="detail-explain">${row.formula?'换算公式：'+esc(row.formula):esc(row.reason)}<br>${esc(m.description)}<br>${esc(m.pricingNote)}尚未计入拼接、搭接、损耗或工艺加量。</div>`);
}
function groups(){
  const grouped=new Map();
  for(const row of result.layerRows){
    const key=row.material?.variantKey||row.layer.materialId;
    if(!grouped.has(key))grouped.set(key,{material:row.material||fallbackMaterial,materialId:key,rows:[]});
    grouped.get(key).rows.push(row);
  }
  return [...grouped.values()];
}
function groupDetail(materialId){
  const group=groups().find(g=>g.materialId===materialId);
  if(!group)return;
  const amount=group.rows.every(r=>r.amount!==null)?group.rows.reduce((s,r)=>s+r.amount,0):null;
  const indices=group.rows.slice(0,40).map(r=>r.index+1).join('、')+(group.rows.length>40?` 等${group.rows.length}层`:'');
  showDialog(group.material.name+' · 合并明细',`<p class="detail-intro">相同材料合并展示，每一层都独立计入金额。</p><dl><div><dt>所在层序</dt><dd>${indices}</dd></div><div><dt>使用层数</dt><dd>${group.rows.length}层</dd></div><div><dt>每层每平方米</dt><dd>${rateMoney(group.rows[0].rate)} /㎡</dd></div><div><dt>本组覆盖面积</dt><dd>${num(result.totalArea)}㎡</dd></div><div><dt>该材料合计</dt><dd>${money(amount)}</dd></div></dl><div class="detail-explain">合计按覆盖面积 × 每层单价 × 使用层数计算。${esc(group.material.description)}</div>`);
}
function specControls(layer,material){
  const base=materialById(layer.materialId),fields=[];
  if(!base)return '<p class="range-note">此材料已调整，请点击更换材料后重新选择。</p>';
  if(base.gsmOptions||base.gsmRange)fields.push(`<label><span>克重（g/㎡）</span><select data-spec="gsm" aria-label="材料克重">${!materialGsmValues(base).includes(material.gsm)?`<option value="${material.gsm}" selected disabled>${material.gsm}g（已取消，请重选）</option>`:''}${materialGsmValues(base).map(value=>`<option value="${value}" ${material.gsm===value?'selected':''}>${value} g/㎡</option>`).join('')}</select></label>`);
  if(base.thicknessRange)fields.push(`<label><span>厚度（mm / T）</span><input type="number" min="${base.thicknessRange.min}" max="${base.thicknessRange.max}" step="any" inputmode="decimal" data-spec="thicknessMm" aria-label="材料厚度" value="${typeof material.thicknessMm==='number'?material.thicknessMm:''}" placeholder="3—10"></label>`);
  if(base.thicknessOptions)fields.push(`<label><span>厚度（mm / T）</span><select data-spec="thicknessMm" aria-label="材料厚度">${!base.thicknessOptions.includes(material.thicknessMm)?'<option value="" selected>原厚度已取消，请重选</option>':''}${base.thicknessOptions.map(value=>`<option value="${value}" ${material.thicknessMm===value?'selected':''}>${value}mm / ${value}T</option>`).join('')}</select></label>`);
  if(base.colors)fields.push(`<label><span>颜色</span><select data-spec="color" aria-label="材料颜色">${!base.colors.includes(material.colorName)?`<option value="${esc(material.colorName)}" selected disabled>${esc(material.colorName)}（已取消，请重选）</option>`:''}${base.colors.map(color=>`<option value="${esc(color)}" ${color===material.colorName?'selected':''}>${esc(color)}</option>`).join('')}</select></label>`);
  const note=base.gsmRange?'克重每50g一档，选择后自动更新报价。':base.thicknessOptions?'仅列出已有生效报价的珍珠棉厚度。':base.thicknessRange?'厚度可在3—10mm范围内填写。':'';
  return fields.length?`<div class="layer-specs">${fields.join('')}</div>${note?`<p class="range-note">${note}</p>`:''}`:'';
}
function layerVisual(index,total){
  const outer=catalog.materials.filter(m=>materialAllowed(m,'outer')&&m.selectable!==false).length,inner=catalog.materials.filter(m=>materialAllowed(m,'inner')&&m.selectable!==false).length;
  if(total===1)return {role:'surface',label:'表层 / 底层',hint:`单层面料 · ${outer}类可选`};
  if(index===0)return {role:'surface',label:'表层面料',hint:`第一层 · ${outer}类面料可选`};
  if(index===total-1)return {role:'backing',label:'底层面料',hint:`最后一层 · ${outer}类面料可选`};
  return {role:'core',label:`夹层 ${index}`,hint:`中间层 · ${inner}类材料可选`};
}
function renderLayers(){
  const pages=Math.max(1,Math.ceil(config.layers.length/PAGE_SIZE));
  layerPage=Math.max(0,Math.min(layerPage,pages-1));
  const start=layerPage*PAGE_SIZE;
  $('#layers').innerHTML=config.layers.slice(start,start+PAGE_SIZE).map((layer,offset)=>{
    const index=start+offset,row=result.layerRows[index],m=row.material||fallbackMaterial;
    const visual=layerVisual(index,config.layers.length);
    const can=action=>{try{editLayers(config.layers,index,action,catalog,()=> 'preview');return true;}catch{return false;}};
    return `<article class="layer-card layer-${visual.role}" data-layer="${esc(layer.id)}" data-layer-role="${visual.role}">
      <div class="layer-top"><span class="layer-number">${String(index+1).padStart(2,'0')}</span><div class="layer-role-title"><span class="layer-position">${visual.label}</span><small>${visual.hint}</small></div>
        <div class="layer-tools"><button type="button" data-action="up" aria-label="第${index+1}层上移" ${can('up')?'':'disabled'}>↑</button><button type="button" data-action="down" aria-label="第${index+1}层下移" ${can('down')?'':'disabled'}>↓</button><button type="button" data-action="duplicate" aria-label="复制第${index+1}层" ${can('duplicate')?'':'disabled'}>＋</button><button type="button" data-action="remove" aria-label="删除第${index+1}层" ${can('remove')?'':'disabled'}>×</button></div>
      </div>
      <div class="layer-content"><div class="material-swatch" style="--swatch:${esc(m.color)}"><i></i><i></i><i></i></div>
        <div class="material-choice"><span class="material-field-label">第${index+1}层材料</span><button type="button" class="material-select" data-action="choose" aria-label="更换第${index+1}层材料：${esc(m.familyName||m.name)}"><strong>${esc(m.familyName||m.name)}</strong><span>更换材料 ⌄</span></button><p>${esc(m.category)} · ${row.position==='outer'?'首尾面料':'中间填充'}</p>${specControls(layer,m)}</div>
        <div class="layer-price"><strong>${rateMoney(row.rate)}${row.rate!==null?'<small>/㎡</small>':''}</strong><button type="button" data-action="detail">报价明细 ↗</button></div>
      </div><p class="layer-warning" role="status" ${row.reason?'':'hidden'}>${esc(row.reason)}</p></article>`;
  }).join('');
  $('#layer-count-input').value=config.layers.length;
  $('#layer-count-input').setAttribute('aria-invalid','false');
  $('#add-layer').disabled=config.layers.length>=MAX_LAYERS;
  $('#layer-pagination').hidden=pages<=1;
  $('#layer-pagination').innerHTML=`<button class="btn light" type="button" data-page="previous" ${layerPage===0?'disabled':''}>上一页</button><span>第 ${layerPage+1} / ${pages} 页 · 共 ${config.layers.length} 层</span><button class="btn light" type="button" data-page="next" ${layerPage===pages-1?'disabled':''}>下一页</button>`;
}
function renderStructure(){
  $('#layer-count').textContent=`共${config.layers.length}层材料`;
  const rows=result.layerRows.slice(0,8),gap=rows.length>5?12:19;
  $('#structure-svg').innerHTML='<defs><filter id="shadow"><feDropShadow dx="0" dy="5" stdDeviation="5" flood-opacity=".09"/></filter></defs><ellipse cx="200" cy="216" rx="146" ry="15" fill="#21392b" opacity=".05"/>'+rows.map((row,i)=>{
    const m=row.material||fallbackMaterial;
    return `<g data-structure-layer="${esc(row.layer.id)}" role="button" tabindex="0" aria-label="查看第${i+1}层${esc(m.name)}报价" transform="translate(0,${i*gap+6})" style="cursor:pointer"><polygon points="55,85 203,22 354,78 204,146" fill="${esc(m.color)}" filter="url(#shadow)"/><polygon points="55,85 204,146 354,78 354,85 204,154 55,92" fill="${esc(m.color)}"/><path d="M55 85 204 146 354 78" fill="none" stroke="#fff" stroke-opacity=".4"/><path d="M90 84 205 36 321 78M122 99l115-49M155 113l114-49M188 127l114-49" fill="none" stroke="#70806a" stroke-opacity=".3"/><text x="370" y="89" text-anchor="middle" fill="#7d8676" font-size="11">${i===0?'表层':i===config.layers.length-1?'底层':i+1}</text></g>`;
  }).reverse().join('')+(config.layers.length>8?`<text x="205" y="245" text-anchor="middle" fill="#71806a" font-size="11">示意前8层，全部${config.layers.length}层均已计价</text>`:'');
}
function accessoryChoice(group){
  return group.variantIds.find(id=>config.accessories.includes(id))||(group.variantIds.includes(config.accessoryChoices?.[group.id])?config.accessoryChoices[group.id]:group.defaultVariant);
}
function renderAccessories(){
  $('#accessories').innerHTML=catalog.accessoryGroups.map(group=>{
    const choice=accessoryChoice(group),accessory=catalog.accessories.find(a=>a.id===choice);
    const selected=group.variantIds.some(id=>config.accessories.includes(id));
    const area=accessory.usage==='area',piece=area?result.pieceArea:config.length,measure=area?'㎡':'米';
    const usage=selected?`<div class="accessory-usage automatic-usage"><span>每床计费${area?'面积':'长度'} <strong id="usage-piece-${choice}">${num(piece)} ${measure}</strong></span><small id="usage-total-${choice}"></small></div>`:'';
    const options=group.variantIds.map(id=>{const a=catalog.accessories.find(x=>x.id===id);return `<option value="${esc(id)}" ${id===choice?'selected':''}>${esc(a.name)}</option>`;}).join('');
    return `<article class="accessory accessory-group ${selected?'selected':''}" data-accessory-card="${group.id}" aria-label="${esc(group.name)}">
      <label class="accessory-choice"><input type="checkbox" data-accessory-enabled="${group.id}" ${selected?'checked':''} aria-label="选用${esc(group.name)}"><span><strong>${esc(group.name)}</strong><small>默认勾选 · 可取消 · 本项只选一种规格</small></span><b>${money(accessory.price)}<small>${esc(units[accessory.unit])}${catalog.demoMode?' · 演示':''}</small></b></label>
      <label class="accessory-variant" for="accessory-variant-${group.id}"><span>${group.id==='hook'?'自粘扣宽度':'线的类型'}</span><select id="accessory-variant-${group.id}" data-accessory-group="${group.id}">${options}</select></label>
      <p class="accessory-description">${esc(accessory.description)}</p>${usage}</article>`;
  }).join('');
  updateUsageHints();
}
function updateUsageHints(){
  for(const row of result.extraRows){
    const measure=row.accessory?.unit==='sqm'?'㎡':'米';
    const piece=document.getElementById('usage-piece-'+row.id);if(piece)piece.textContent=num(row.perPiece)+' '+measure;
    const hint=document.getElementById('usage-total-'+row.id);
    if(hint)hint.textContent=row.quantity===null?'请先完善本组尺寸和床数':`本组计费 ${num(row.quantity)} ${measure}（${num(row.perPiece)}${measure}/床 × ${num(config.quantity)}床）`;
  }
}
function renderSummary(){
  $('#quote-title').textContent=(activeItem().name||'当前配置')+'报价';
  $('#quote-size').innerHTML=result.totalArea!==null?`<strong>${num(config.length)}m × ${num(config.width)}m <span>× ${num(config.quantity)} 床</span></strong><small>单床 ${num(result.pieceArea)}㎡ · 合计 ${num(result.totalArea)}㎡ · ${config.layers.length}层</small>`:'请先完善尺寸与床数';
  $('#area-hint').innerHTML=result.totalArea!==null?`单床 <strong>${num(result.pieceArea)}㎡</strong><span>× ${num(config.quantity)}床</span><span>本组合计 <strong>${num(result.totalArea)}㎡</strong></span>`:'填写有效规格后，自动计算单床与本组面积。';
  $('#dimension-errors').hidden=!result.dimensionIssues.length;
  $('#dimension-errors').textContent=result.dimensionIssues.join('；');
  $('#length').setAttribute('aria-invalid',String(!(typeof config.length==='number'&&config.length>=rules.minLength&&config.length<=rules.maxLength)));
  $('#width').setAttribute('aria-invalid',String(!rules.widths.includes(config.width)));
  $('#quantity').setAttribute('aria-invalid',String(!(Number.isSafeInteger(config.quantity)&&config.quantity>=1&&config.quantity<=1e7)));
  document.querySelectorAll('[data-length]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.length)===config.length)));
  $('#combination-summary').textContent=`共${config.layers.length}层 · ${new Set(config.layers.map(l=>l.materialId)).size}种材料 · 材料 ${rateMoney(result.materialRate)}/㎡`;
  if(result.layerRows.length<=PAGE_SIZE){
    $('#quote-materials').innerHTML=result.layerRows.map(r=>`<div class="quote-line material-line"><span><i style="background:${esc((r.material||fallbackMaterial).color)}"></i><b>${String(r.index+1).padStart(2,'0')}</b>${esc((r.material||fallbackMaterial).name)}</span><button type="button" data-summary-layer="${esc(r.layer.id)}" aria-label="查看第${r.index+1}层报价">${money(r.amount)}<small>${r.rate===null?'单价待确认':rateMoney(r.rate)+'/㎡'}</small></button></div>`).join('');
  }else{
    $('#quote-materials').innerHTML=groups().map(g=>{
      const amount=g.rows.every(r=>r.amount!==null)?g.rows.reduce((s,r)=>s+r.amount,0):null;
      return `<div class="quote-line material-line"><span><i style="background:${esc(g.material.color)}"></i>${esc(g.material.name)}<b>×${g.rows.length}层</b></span><button type="button" data-summary-material="${esc(g.materialId)}">${money(amount)}<small>${rateMoney(g.rows[0].rate)}/㎡/层</small></button></div>`;
    }).join('')+'<p class="field-help">同材料、同规格和颜色已合并展示，全部层数均计入总价。逐层配置见左侧分页。</p>';
  }
  updateUsageHints();
  $('#material-total').textContent=money(result.materialAmount);
  $('#accessory-total').textContent=config.accessories.length?money(result.extraAmount):'未选择辅料';
  $('#quote-accessories').innerHTML=result.extraRows.map(r=>`<div class="quote-line extra-line"><span>${esc(r.accessory?.name||'辅料待确认')} <small>${num(r.quantity)} ${r.quantity===null?'':({meter:'米',sqm:'㎡',piece:'床',order:'单'}[r.accessory?.unit]||'')}</small></span><b>${money(r.amount)}</b></div>`).join('');
  $('#processing-total').textContent=money(result.processingAmount);
  $('#processing-basis').textContent=result.processing.basis;
  $('#grand-total').textContent=money(result.total);
  $('#unit-prices').textContent=result.total!==null?`每床 ${money(result.perPiece)} · 折合 ${money(result.perSqm)}/㎡`:'规格和销售单价补齐后自动汇总';
  $('#quote-badge').textContent=catalog.demoMode?'演示报价':result.total===null?'待确认':'参考报价';
  $('#quote-badge').className=catalog.demoMode||result.total===null?'pending':'ready';
  $('.grand-total>span').textContent=catalog.demoMode?'当前组小计 · 演示':'当前组小计';
  $('.mobile-quote-bar small').textContent=catalog.demoMode?'整单演示总价':'整单总价';
  $('#quote-issues').innerHTML=result.issues.length?`<strong>还有 ${result.issues.length} 项待补齐</strong><ul>${result.issues.slice(0,7).map(s=>`<li>${esc(s)}</li>`).join('')}</ul>`:`<p>已按当前销售报价试算。${config.width===3?'3米宽的拼接方式与加量待确认。':''}工艺、税费及运费仍须双方确认。</p>`;
}
function update(renderCards=false){
  syncActiveItem();orderResult=calculateOrder(order,catalog);result=orderResult.rows.find(row=>row.item.id===order.activeItemId).result;renderSummary();renderOrderManager();renderPriceSource();
  if(renderCards){renderLayers();renderStructure();}
}
function setLayers(layers,message,nextPage=layerPage){
  const issues=layerPlacementIssues(layers,catalog);
  if(issues.length){showDialog('该操作不符合选料范围',`<p class="detail-intro">${esc(issues.slice(0,2).join('；'))}。当前配置保持原样。</p>`,'返回配置');return false;}
  layerPage=nextPage;config.layers=layers;update(true);if(message)notify(message);return true;
}

function applyLayerCount(){
  const input=$('#layer-count-input'),target=input.valueAsNumber;
  let next;
  try{next=resizeLayers(config.layers,target,newLayerMaterial(),id);}catch(e){input.setAttribute('aria-invalid','true');notify(e.message);return;}
  if(target===config.layers.length){notify('层数未变化，可逐层更换材料');return;}
  if(target<config.layers.length){
    const retained=new Set(next.map(l=>l.id)),removed=config.layers.filter(l=>!retained.has(l.id));
    showDialog(`调整为${target}层前，请核对`, `<p class="detail-intro">${target===1?'将保留当前第1层材料。':'将尽量保留当前表层和底层，优先减少靠近底层的夹层。'}确认后才会调整。</p><div class="detail-explain">将移除 ${removed.length} 层：${removed.slice(0,12).map(l=>esc((resolveMaterial(l,catalog)||fallbackMaterial).name)).join('、')}${removed.length>12?'等':''}。</div>`, `确认调整为${target}层`,()=>{setLayers(next,`已调整为${target}层`,0);});
  }else{setLayers(next,`已调整为${target}层`,0);}
}
function matchesSearch(material,term){
  const text=`${material.name} ${material.description} ${material.category} ${material.gsm??''}`.toLowerCase();
  return term.split(/\s+/).filter(Boolean).every(token=>{
    if(text.includes(token))return true;
    const value=Number(token.replace(/g\/?㎡?|mm|克|毫米/g,''));
    return Number.isFinite(value)&&value>0&&(materialGsmValues(material).includes(value)||(material.thicknessRange&&value>=material.thicknessRange.min&&value<=material.thicknessRange.max));
  });
}
function renderMaterialPicker(){
  const term=$('#material-search').value.trim().toLowerCase();
  const index=config.layers.findIndex(l=>l.id===pickerLayerId),position=layerPosition(index,config.layers.length);
  const available=catalog.materials.filter(m=>materialAllowed(m,position)&&m.selectable!==false);
  const filtered=available.filter(m=>(!pickerCategory||m.category===pickerCategory)&&(!term||matchesSearch(m,term)));
  const selected=config.layers[index];
  const categories=['',...new Set(available.map(m=>m.category))];
  $('#material-filters').innerHTML=categories.map(category=>`<button type="button" data-category="${esc(category)}" aria-pressed="${category===pickerCategory}">${esc(category||'本层全部材料')}</button>`).join('');
  $('#material-search-status').textContent=`找到${filtered.length}项。${position==='outer'?'按首尾面料清单筛选':'中间材料可重复搭配'}，选择后可调整具体规格。`;
  $('#material-options').innerHTML=filtered.length?filtered.map(base=>{
    const material=resolveMaterial(base.id===selected?.materialId?selected:{materialId:base.id},catalog);
    const rate=material.specIssues.length?{value:null}:unitPricePerSqm(material,{allowAssumedGsm:catalog.demoMode===true});
    return `<button type="button" class="material-option ${selected?.materialId===base.id?'chosen':''}" data-pick="${esc(base.id)}" aria-label="选择${esc(base.name)}"><span class="picker-swatch" style="background:${esc(material.color)}"></span><span class="picker-name"><strong>${esc(base.name)}</strong><small>${esc(base.category)} · ${selected?.materialId===base.id?'当前已选':'选择后配置克重、厚度或颜色'}</small><small>${esc(base.description)}</small></span><span class="picker-price"><strong>${rateMoney(rate.value)}</strong><small>${rate.value===null?'待确认':catalog.demoMode?'/㎡ · 当前演示规格':'/㎡ · 当前生效规格'}</small><b>${selected?.materialId===base.id?'已选 ✓':'选用 →'}</b></span></button>`;
  }).join(''):'<p class="empty-materials">本层未找到该材料。首尾可选PE布、无纺布、正品无纺布；中间可选珍珠棉、太空棉、再生棉、拉力毡、正品无纺布。</p>';
}
function openMaterialPicker(layerId){
  pickerLayerId=layerId;pickerCategory='';$('#material-search').value='';
  const index=config.layers.findIndex(l=>l.id===layerId),position=layerPosition(index,config.layers.length);
  $('#material-title').textContent=`为第${index+1}层选择${position==='outer'?'面料':'中间材料'}`;
  $('#material-library-info').textContent=`本层为${position==='outer'?'首尾面料':'中间夹层'}，只显示允许使用的材料。无纺布（拉力毡）与正品无纺布可用于首尾和夹层；区间克重每50g一档，珍珠棉只选已有报价的厚度。`;
  renderMaterialPicker();$('#material-dialog').showModal();$('#material-search').focus();
}
function restore(raw){
  const restored=validOrder(raw,catalog);
  order=restored;config=activeItem().configuration;layerPage=0;
  for(const key of ['length','width','quantity'])$('#'+key).value=config[key]??'';
  $('#order-item-name').value=activeItem().name;
  update(true);renderAccessories();
  notify(orderResult.total===null?'整单已载入，请完善各组配置与价格':'整单已载入，全部配置已按当前生效价格和计费规则重算');
}
function quoteText(){
  syncActiveItem();orderResult=calculateOrder(order,catalog);
  const snapshot=makeQuoteSnapshot(orderResult,catalog);
  const lines=[catalog.company+'｜组合订单报价清单',catalog.demoMode?'【演示价格，非正式报价】':'',`本单：${order.items.length}组配置，共${num(orderResult.totalQuantity)}床，合计${num(orderResult.totalArea)}㎡`];
  for(const row of orderResult.rows){
    const c=row.item.configuration,r=row.result;
    lines.push('',`【${row.index+1} / ${row.name}】`,`规格：${num(c.length)}m × ${num(c.width)}m × ${num(c.quantity)}床`,`面积：${num(r.totalArea)}㎡；层数：${c.layers.length}`,'用料（表层→底层）：',...r.layerRows.map(layer=>`${layer.index+1}. ${(layer.material||fallbackMaterial).name}：${rateMoney(layer.rate)}/㎡；本层 ${money(layer.amount)}`),`材料合计：${money(r.materialAmount)}`,`辅料：${r.extraRows.length?r.extraRows.map(extra=>(extra.accessory?.name||'待确认')+' '+num(extra.quantity)+(extra.accessory?.unit==='sqm'?'㎡':'米')+'（'+num(extra.perPiece)+(extra.accessory?.unit==='sqm'?'㎡':'米')+'/床） '+money(extra.amount)).join('；'):'未选择'}`,`加工报价：${money(r.processingAmount)}；${r.processing.basis}`,`本组小计：${money(r.total)}`,`每床：${money(r.perPiece)}；每平方米：${quoteFormulaRate(r.total,r.totalArea)?.text||'待完善'}元/㎡`,quotePriceFormula(snapshot.rows[row.index]));
    if(r.issues.length)lines.push('待完善：'+r.issues.join('；'));
  }
  lines.push('',`整单合计：${money(orderResult.total)}`,...quoteOrderSummary(snapshot),`报价版本：${catalog.version}`,'每组金额取到分后汇总；任何一组未填完整时，整单总价保持待完善。',`${catalog.terms.tax}；${catalog.terms.shipping}。`,`${catalog.accessories.find(a=>a.id==='threadStrong')?.unit==='sqm'?'自粘扣按成品长度×床数计费；线按成品面积（长×宽×床数）计费':'自粘扣和线均按成品长度×床数计费'}；最终按双方确认的规格、工艺和报价执行。`,window.PUBLIC_BRAND?.phone?`厂家咨询：${window.PUBLIC_BRAND.phone}`:'');
  return lines.filter(line=>line!==undefined).join('\n');
}
async function copy(text){
  if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(text);return;}catch{}}
  const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();
  const copied=document.execCommand('copy');ta.remove();if(!copied)throw new Error('请手动复制清单');
}
function downloadFile(blob,filename){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;
  ($('#quote-export-dialog').open?$('#quote-export-dialog'):document.body).appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function renderReviewedQuote(){
  $('#quote-export-meta').textContent=`${reviewedQuote.demoMode?'演示价格 · 非正式报价':'参考销售报价'}｜${reviewedQuote.rows.length}组配置｜${reviewedQuote.time}（北京时间）｜${reviewedQuote.version}${reviewedQuote.verifiedBy==='server'?'｜已后台核价':''}`;
  $('#quote-export-table').innerHTML=quoteTableHTML(reviewedQuote);
  $('#quote-export-notes').innerHTML=reviewedQuote.notes.map(note=>`<li>${esc(note)}</li>`).join('');
  $('#quote-export-issues').hidden=reviewedQuote.complete;
  $('#quote-export-issues').textContent=reviewedQuote.complete?'':`请先完善全部配置再导出：${reviewedQuote.issues.slice(0,8).join('；')}${reviewedQuote.issues.length>8?'；还有其他待填项，请返回逐组核对。':''}`;
  $('#quote-export-status').textContent=reviewedQuote.complete?'请浏览全部配置，核对后选择一种格式确认导出。':'尚有待填写项目，请返回修改。';
  for(const selector of ['#confirm-export-image','#confirm-export-table'])$(selector).disabled=!reviewedQuote.complete||exportBusy||reviewBusy;
}
async function previewOrderQuote(){
  if(reviewBusy||exportBusy||refreshBusy||copyBusy)return;
  update();reviewedOrder=structuredClone(order);reviewedQuote=makeQuoteSnapshot(orderResult,catalog,new Date(),window.PUBLIC_BRAND);
  const request=++reviewRequest;
  if(priceBackend){reviewBusy=true;reviewedQuote.complete=false;}
  renderReviewedQuote();
  if(!$('#quote-export-dialog').open)$('#quote-export-dialog').showModal();
  $('#quote-export-scroll').scrollTop=0;
  if(!priceBackend)return;
  $('#quote-export-status').textContent='正在按后台生效价格核价，请稍候…';renderPriceSource();
  try{
    const quote=await verifiedQuote(reviewedOrder);if(request!==reviewRequest)return;
    reviewedQuote=quote;priceStale=false;lastPriceError='';
  }catch(error){
    if(request!==reviewRequest)return;
    reviewedQuote.complete=false;reviewedQuote.issues=[error.message];
    if(error.code==='PRICE_CHANGED'){priceStale=true;lastPriceError=error.message;}
  }finally{
    reviewBusy=false;
    if(request===reviewRequest){renderReviewedQuote();if(!reviewedQuote.complete&&reviewedQuote.issues.length)$('#quote-export-status').textContent=reviewedQuote.issues[0];}
    renderPriceSource();
  }
}
async function exportReviewedQuote(format){
  if(exportBusy||reviewBusy||!reviewedQuote?.complete)return;
  exportBusy=true;for(const selector of ['#confirm-export-image','#confirm-export-table','#close-quote-export','#back-quote-export'])$(selector).disabled=true;
  $('#quote-export-status').textContent=priceBackend?'正在复核后台最新生效版本…':format==='image'?'正在生成图片，请稍候…':'正在生成整单表格…';
  try{
    if(priceBackend){
      const latest=await verifiedQuote(reviewedOrder);
      if(!latest.complete)throw new Error('后台核价存在待确认项目，请返回配置重新核对。');
      // Keep the quote explicitly reviewed by the user; only verify that the
      // exact same active version still prices it identically before export.
      if(JSON.stringify(latest.rows)!==JSON.stringify(reviewedQuote.rows)||latest.total!==reviewedQuote.total)throw new Error('核价金额与预览不一致，请返回配置重新核对。');
    }
    if(format==='image'){
      if(document.fonts?.ready)await document.fonts.ready;
      const file=await quoteImageFile(reviewedQuote,()=>document.createElement('canvas'),document.getElementById('quote-export-logo'));downloadFile(file.blob,file.filename);
      $('#quote-export-status').textContent=file.pageCount===1?'整单图片已导出，包含全部配置与整单合计。':`已导出${file.pageCount}页图片压缩包，解压后按编号浏览，全部配置均已保留。`;
    }else{
      downloadFile(new Blob([quoteCSV(reviewedQuote)],{type:'text/csv;charset=utf-8'}),`鑫源鼎丰-整单${reviewedQuote.demoMode?'演示':''}报价.csv`);
      $('#quote-export-status').textContent='整单表格已导出，可用 Excel / WPS 打开，包含全部配置与整单合计。';
    }
  }catch(error){
    if(error.code==='PRICE_CHANGED'){priceStale=true;lastPriceError=error.message;reviewedQuote.complete=false;}
    $('#quote-export-status').textContent=error.message||'导出失败，请重试或选择另一种格式。';
  }finally{exportBusy=false;for(const selector of ['#confirm-export-image','#confirm-export-table'])$(selector).disabled=!reviewedQuote?.complete;for(const selector of ['#close-quote-export','#back-quote-export'])$(selector).disabled=false;renderPriceSource();}
}

for(const selector of ['#preview-order-quote','#preview-order-quote-top'])$(selector).addEventListener('click',previewOrderQuote);
for(const selector of ['#close-quote-export','#back-quote-export'])$(selector).addEventListener('click',()=>{if(!exportBusy)$('#quote-export-dialog').close();});
$('#quote-export-dialog').addEventListener('cancel',event=>{if(exportBusy)event.preventDefault();});
$('#quote-export-dialog').addEventListener('close',()=>{reviewRequest++;reviewedQuote=null;reviewedOrder=null;});
$('#confirm-export-image').addEventListener('click',()=>exportReviewedQuote('image'));
$('#confirm-export-table').addEventListener('click',()=>exportReviewedQuote('table'));

$('#layers').addEventListener('click',e=>{
  const button=e.target.closest('[data-action]');if(!button)return;
  const layerId=button.closest('[data-layer]').dataset.layer,index=config.layers.findIndex(l=>l.id===layerId),action=button.dataset.action;
  if(index<0)return;
  if(action==='detail'){layerDetail(layerId);return;}
  if(action==='choose'){openMaterialPicker(layerId);return;}
  try{
    const next=editLayers(config.layers,index,action,catalog,id);
    const nextIndex=action==='up'?index-1:action==='down'||action==='duplicate'?index+1:index;
    setLayers(next,null,Math.floor(nextIndex/PAGE_SIZE));
  }catch(error){notify(error.message);}
});
$('#add-layer').addEventListener('click',()=>{
  if(config.layers.length>=MAX_LAYERS){notify(`当前单次试算最多支持${MAX_LAYERS}层`);return;}
  const index=config.layers.length>=2?config.layers.length-1:config.layers.length;
  const next=resizeLayers(config.layers,config.layers.length+1,newLayerMaterial(),id);setLayers(next,null,Math.floor(index/PAGE_SIZE));
});
$('#apply-layer-count').addEventListener('click',applyLayerCount);
$('#layer-count-input').addEventListener('keydown',e=>{if(e.key==='Enter')applyLayerCount();});
$('#reset-layers').addEventListener('click',()=>showDialog('恢复四层示例？','<p class="detail-intro">将用120g PE布、500g再生棉、3mm珍珠棉和400g黑正品无纺布替换当前用料。当前组尺寸、床数和辅料选择保持不变，其他配置不受影响。</p>','恢复四层示例',()=>{layerPage=0;setLayers(defaults(),'已恢复四层示例');}));
$('#layer-pagination').addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(!b)return;layerPage+=b.dataset.page==='next'?1:-1;renderLayers();$('#layer-section').scrollIntoView({block:'start'});});
for(const key of ['length','width','quantity'])$('#'+key).addEventListener(key==='width'?'change':'input',e=>{config[key]=e.target.value===''?null:Number(e.target.value);update();});
document.querySelectorAll('[data-length]').forEach(b=>b.addEventListener('click',()=>{config.length=Number(b.dataset.length);$('#length').value=config.length;update();}));
$('#accessories').addEventListener('change',e=>{
  const groupId=e.target.dataset.accessoryEnabled||e.target.dataset.accessoryGroup;
  const group=catalog.accessoryGroups.find(g=>g.id===groupId);if(!group)return;
  const checkbox=e.target.type==='checkbox';
  const enabled=checkbox?e.target.checked:group.variantIds.some(id=>config.accessories.includes(id));
  const variant=checkbox?accessoryChoice(group):e.target.value;
  try{config=chooseAccessory(config,groupId,variant,enabled,catalog);update();renderAccessories();
    const target=checkbox?document.querySelector(`[data-accessory-enabled="${groupId}"]`):document.getElementById('accessory-variant-'+groupId);target?.focus();
    if(!checkbox&&!enabled)notify('规格已选择，勾选该辅料后计入报价');
  }catch(error){notify(error.message);}
});
$('#quote-materials').addEventListener('click',e=>{const layer=e.target.closest('[data-summary-layer]'),material=e.target.closest('[data-summary-material]');if(layer)layerDetail(layer.dataset.summaryLayer);if(material)groupDetail(material.dataset.summaryMaterial);});
for(const event of ['click','keydown'])$('#structure-svg').addEventListener(event,e=>{const g=e.target.closest('[data-structure-layer]');if(!g||event==='keydown'&&!['Enter',' '].includes(e.key))return;e.preventDefault();layerDetail(g.dataset.structureLayer);});
$('#material-search').addEventListener('input',renderMaterialPicker);
$('#material-filters').addEventListener('click',e=>{const b=e.target.closest('[data-category]');if(b){pickerCategory=b.dataset.category;renderMaterialPicker();}});
$('#material-options').addEventListener('click',e=>{
  const b=e.target.closest('[data-pick]');if(!b)return;
  const layer=config.layers.find(l=>l.id===pickerLayerId);if(!layer)return;
  const index=config.layers.indexOf(layer),material=materialById(b.dataset.pick);
  if(!materialAllowed(material,layerPosition(index,config.layers.length))){notify('本层只能选择指定范围内的材料');return;}
  if(layer.materialId!==b.dataset.pick){layer.materialId=b.dataset.pick;delete layer.spec;}$('#material-dialog').close();update(true);layerDetail(layer.id);
});
for(const selector of ['#close-material-dialog','#cancel-material-dialog'])$(selector).addEventListener('click',()=>$('#material-dialog').close());
$('#processing-detail').addEventListener('click',()=>showDialog('加工报价说明',`<p class="detail-intro">${esc(result.processing.basis)}</p><dl><div><dt>本组加工单价</dt><dd>${rateMoney(result.processing.price)} ${esc(units[result.processing.unit]||'')}</dd></div><div><dt>本组加工金额</dt><dd>${money(result.processingAmount)}</dd></div></dl><div class="detail-explain">${esc(catalog.processing.note)}。最低加工费和特殊工艺另行确认。</div>`));
$('#close-dialog').addEventListener('click',()=>$('#detail-dialog').close());
$('#confirm-dialog').addEventListener('click',()=>{const action=dialogAction;dialogAction=null;$('#detail-dialog').close();if(action)action();});
$('#detail-dialog').addEventListener('close',()=>{dialogAction=null;$('#layer-count-input').value=config.layers.length;});
for(const selector of ['#detail-dialog','#material-dialog'])$(selector).addEventListener('click',e=>{if(e.target!==$(selector))return;const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();});
$('#copy-quote').addEventListener('click',async()=>{
  if(copyBusy||exportBusy||reviewBusy||refreshBusy)return;copyBusy=true;let text='';
  try{
    if(priceBackend){syncActiveItem();const quote=await verifiedQuote(structuredClone(order));if(!quote.complete)throw new Error('请先补齐全部配置及售价再复制整单报价。');text=[quote.company+'｜组合订单报价清单',quote.demoMode?'【演示价格，非正式报价】':'',...quoteTableRows(quote).flatMap((cells,index)=>[cells.flatMap(lines=>lines).join('\n'),quotePriceFormula(quote.rows[index]),'']),`整单合计：${money(quote.total)}`,...quoteOrderSummary(quote),`报价版本：${quote.version}`,...quote.notes].filter(Boolean).join('\n');}
    else text=quoteText();
    try{await copy(text);notify('清单已复制，请核对后自行发送');}catch{showDialog('请手动复制配置清单',`<textarea class="copy-text" rows="12" readonly>${esc(text)}</textarea>`);}
  }catch(error){if(error.code==='PRICE_CHANGED'){priceStale=true;lastPriceError=error.message;renderPriceSource();}notify(error.message);}
  finally{copyBusy=false;}
});
$('#save-config').addEventListener('click',()=>{try{syncActiveItem();localStorage.setItem(STORAGE_KEY,JSON.stringify(order));notify('整单全部配置已保存在本机浏览器');}catch{notify('当前浏览器无法保存，请下载整单配置文件');}});
$('#load-config').addEventListener('click',()=>{try{const raw=localStorage.getItem(STORAGE_KEY)||localStorage.getItem(LEGACY_STORAGE_KEY);if(!raw){notify('本机尚未保存整单或旧配置');return;}restore(JSON.parse(raw));}catch(e){notify(e.message||'配置无法恢复，请重新选择');}});
$('#download-config').addEventListener('click',()=>{
  update();
  const exportData={schemaVersion:2,kind:'xydf-public-order',exportedAt:new Date().toISOString(),publicQuoteVersion:catalog.version,order,publicQuoteSnapshot:{demoMode:catalog.demoMode===true,total:orderResult.total,totalArea:orderResult.totalArea,totalQuantity:orderResult.totalQuantity,items:orderResult.rows.map(row=>({name:row.name,total:row.result.total,perPiece:row.result.perPiece,perSqm:row.result.perSqm,materials:row.result.layerRows.map(layer=>({name:layer.material?.name,quotedPerSqm:layer.rate,amount:layer.amount})),processing:row.result.processingAmount,accessories:row.result.extraRows.map(extra=>({name:extra.accessory?.name,quantity:extra.quantity,perPiece:extra.perPiece,amount:extra.amount}))})),terms:catalog.terms}};
  const url=URL.createObjectURL(new Blob([JSON.stringify(exportData,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='鑫源鼎丰-组合订单配置.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notify('整单已下载，包含全部配置，可在其他电脑导入');
});
$('#import-config').addEventListener('click',()=>$('#config-file').click());
$('#config-file').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;try{if(file.size>20*1024*1024)throw new Error('配置文件过大，请使用本页下载的JSON配置');restore(JSON.parse(await file.text()));}catch(error){notify(error.message||'配置文件无法读取');}finally{e.target.value='';}});


function changeLayerSpec(e){
  const field=e.target.closest('[data-spec]');
  if(!field||e.type==='input'&&field.tagName!=='INPUT'||e.type==='change'&&field.tagName==='INPUT')return;
  const card=field.closest('[data-layer]'),layer=config.layers.find(l=>l.id===card.dataset.layer);
  if(!layer)return;
  const value=field.dataset.spec==='color'?field.value:field.value===''?null:Number(field.value);
  layer.spec={...resolveMaterial(layer,catalog).spec,[field.dataset.spec]:value};
  update();renderStructure();
  const row=result.layerRows.find(r=>r.layer.id===layer.id);
  card.querySelector('.layer-price strong').innerHTML=rateMoney(row.rate)+(row.rate===null?'':'<small>/㎡</small>');
  card.querySelector('.material-swatch').style.setProperty('--swatch',row.material.color);
  const warning=card.querySelector('.layer-warning');warning.textContent=row.reason;warning.hidden=!row.reason;
  field.setAttribute('aria-invalid',String(row.material.specIssues.length>0));
}
$('#layers').addEventListener('input',changeLayerSpec);
$('#layers').addEventListener('change',changeLayerSpec);


$('#order-item-list').addEventListener('click',e=>{const button=e.target.closest('[data-order-item]');if(button){selectOrderItem(button.dataset.orderItem);$('#active-config-caption').scrollIntoView({block:'start'});}});
$('#order-item-name').addEventListener('input',e=>{activeItem().name=e.target.value.slice(0,60);update();});
$('#add-order-item').addEventListener('click',()=>{
  if(order.items.length>=MAX_ORDER_ITEMS){notify(`当前一单最多支持${MAX_ORDER_ITEMS}组配置`);return;}
  syncActiveItem();const item={id:id(),name:nextItemName(),configuration:makeConfiguration({length:null,quantity:1})};order.items.push(item);selectOrderItem(item.id);$('#length').focus();notify('已新增一组独立配置，请填写长度和床数');
});
$('#duplicate-order-item').addEventListener('click',()=>{
  if(order.items.length>=MAX_ORDER_ITEMS){notify(`当前一单最多支持${MAX_ORDER_ITEMS}组配置`);return;}
  syncActiveItem();const item={id:id(),name:nextItemName(),configuration:cloneConfiguration(config,id)};order.items.push(item);selectOrderItem(item.id);notify('已复制为独立配置，修改不会影响原配置');
});
$('#remove-order-item').addEventListener('click',()=>{
  if(order.items.length<=1)return;
  const current=activeItem(),index=order.items.indexOf(current),row=orderResult.rows[index];
  showDialog('删除这组配置？',`<p class="detail-intro">将从本单移除「${esc(current.name)}」：${num(config.length)}米 × ${num(config.width)}米 × ${num(config.quantity)}床，本组小计${money(row.result.total)}。其他配置保留。</p>`,'确认删除此组',()=>{
    order.items=order.items.filter(item=>item.id!==current.id);const next=order.items[Math.min(index,order.items.length-1)];order.activeItemId=next.id;config=next.configuration;selectOrderItem(next.id);notify('已移除该配置，整单金额已重新汇总');
  });
});

function renderNewLayerOptions(){const chosen=$('#new-layer-material').value||'cotton500';$('#new-layer-material').innerHTML=catalog.materials.filter(m=>materialAllowed(m,'inner')&&m.selectable!==false).map(m=>`<option value="${esc(m.id)}" ${m.id===chosen?'selected':''}>${esc(m.name)}</option>`).join('');}
renderNewLayerOptions();
update(true);renderAccessories();
if(priceBackend)installAutomaticPrices({refresh:refreshActivePrices,isBusy:()=>refreshBusy||reviewBusy||exportBusy||copyBusy||Boolean(document.querySelector('dialog[open]'))||Boolean(document.activeElement?.matches('input,select,textarea'))});
