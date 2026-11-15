// Customer-facing exports use the same calculated snapshot as the review table.
// No network, external assets, historical totals, purchasing costs or profits.
export const quoteMoney=value=>typeof value==='number'&&Number.isFinite(value)?'¥'+new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(value):'待完善';
export const quoteRate=value=>typeof value==='number'&&Number.isFinite(value)?'¥'+new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:6}).format(value):'待完善';
export const quoteNumber=value=>typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6}).format(value):'待填写';
const quoteEscape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const quoteAmount=value=>typeof value==='number'&&Number.isFinite(value)?Number(new Intl.NumberFormat('en-US',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2}).format(value)):'';
const quoteNumeric=value=>typeof value==='number'&&Number.isFinite(value)?Number(value.toFixed(6)):'';
export const QUOTE_FORMAT_VERSION=23;
// Choose enough decimal places for the displayed multiplication to reproduce
// the already rounded group amount. This never changes the calculated quote.
export function quoteFormulaRate(total,area){
  if(typeof total!=='number'||!Number.isFinite(total)||typeof area!=='number'||!Number.isFinite(area)||area<=0)return null;
  const rate=total/area;
  for(let digits=6;digits<=12;digits++){
    const text=new Intl.NumberFormat('en-US',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:digits}).format(rate),value=Number(text);
    if(quoteAmount(value*area)===quoteAmount(total))return {value,text,exact:true};
  }
  const text=new Intl.NumberFormat('en-US',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:12}).format(rate);
  return {value:Number(text),text,exact:false};
}
export function quotePriceFormula(row){
  const rate=quoteFormulaRate(row.total,row.area);
  const dimension=value=>typeof value==='number'&&Number.isFinite(value)?String(value):'待填写';
  return `${dimension(row.length)}米 × ${dimension(row.width)}米 × ${dimension(row.quantity)}床 × ${rate?rate.text:'待完善'}元/㎡ ${rate?.exact?'=':rate?'≈':'='} ${quoteMoney(row.total)}`;
}
export function quoteOrderSummary(quote){
  const rate=quoteFormulaRate(quote.total,quote.totalArea);
  return [`${quote.rows.length}组 · ${quoteNumber(quote.totalQuantity)}床 · ${quoteNumber(quote.totalArea)}㎡`,`整单综合均价：${rate?rate.text+'元/㎡':'待完善'}（总金额 ÷ 总面积）`];
}
export const QUOTE_HEADERS=['配置与规格','逐层用料（表层 → 底层）','辅料与计费','单价与费用','本组小计'];

export function makeQuoteSnapshot(calculated,catalog,createdAt=new Date(),brand={}){
  const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(createdAt);
  const rows=calculated.rows.map(row=>{
    const c=row.item.configuration,r=row.result,materials=[];
    for(const layer of r.layerRows){
      const previous=materials.at(-1),key=layer.material?.variantKey||layer.layer.materialId;
      // Only consecutive, identical layers are condensed; start/end retain order.
      if(previous&&previous.start>1&&layer.index<c.layers.length-1&&previous.key===key&&previous.rate===layer.rate){previous.end=layer.index+1;}
      else materials.push({key,start:layer.index+1,end:layer.index+1,name:layer.material?.name||'材料待确认',rate:layer.rate});
    }
    return {index:row.index,name:row.name,length:c.length,width:c.width,quantity:c.quantity,area:r.totalArea,layerCount:c.layers.length,materials,accessories:r.extraRows.map(extra=>({group:(catalog.accessoryGroups||[]).find(group=>group.variantIds.includes(extra.id))?.id||'',name:extra.accessory?.name||'辅料待确认',price:extra.accessory?.price??null,quantity:extra.quantity,perPiece:extra.perPiece,unit:extra.accessory?.unit||'meter',usage:extra.accessory?.usage||'length',amount:extra.amount})),materialAmount:r.materialAmount,extraAmount:r.extraAmount,processingAmount:r.processingAmount,processing:r.processing?structuredClone(r.processing):null,perPiece:r.perPiece,perSqm:r.perSqm,total:r.total,issues:[...r.issues]};
  });
  const phone=typeof brand?.phone==='string'?brand.phone.trim().slice(0,80):'';
  return {company:catalog.company,version:catalog.version,demoMode:catalog.demoMode===true,createdAt:createdAt.toISOString(),time,rows,total:calculated.total,totalArea:calculated.totalArea,totalQuantity:calculated.totalQuantity,complete:typeof calculated.total==='number'&&Number.isFinite(calculated.total)&&rows.every(row=>row.total!==null),issues:[...calculated.issues],notes:[catalog.demoMode?'所有金额为演示销售报价，非正式报价。':'当前为参考销售报价，最终以双方确认为准。',`${catalog.terms.tax}；${catalog.terms.shipping}。`,(catalog.accessories.some(a=>a.id.startsWith('thread')&&a.unit==='sqm')?'自粘扣按长度×床数计费；线按面积（长×宽×床数）计费。':'自粘扣和线均按各组成品长度 × 床数计费。')+'拼接、损耗、工艺及交期待确认。','每组小计取到分后汇总；导出仅保存报价清单，不代表已下单。',...(catalog.priceSource?.kind==='managed-active'?[`使用价格：${catalog.version}${catalog.priceSource.activatedAt?'；生效时间 '+new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(catalog.priceSource.activatedAt)):''}。价格后续如有调整，请重新核对。`]:[]),...(phone?[`厂家咨询：${phone}（规格、工艺和报价请另行核对）。`]:[])]};
}
export function quoteMaterialText(material,layerCount){
  const role=material.start===1?(layerCount===1?'表层/底层':'表层'):material.start===layerCount?'底层':material.start===material.end?`第${material.start}层`:`第${material.start}—${material.end}层`;
  return `${role} · ${material.name}${material.end>material.start?` × ${material.end-material.start+1}层`:''}（${quoteRate(material.rate)}/㎡/层）`;
}
export function quoteTableRows(quote){
  return quote.rows.map(row=>[
    [row.name,`${quoteNumber(row.length)}m × ${quoteNumber(row.width)}m`,`${quoteNumber(row.quantity)}床 · ${quoteNumber(row.area)}㎡`,`${row.layerCount}层材料`],
    row.materials.map(material=>quoteMaterialText(material,row.layerCount)),
    row.accessories.length?row.accessories.flatMap(extra=>[extra.name,`${quoteNumber(extra.quantity)}${extra.unit==='sqm'?'㎡':'米'} × ${quoteRate(extra.price)}/${extra.unit==='sqm'?'㎡':'米'} = ${quoteMoney(extra.amount)}`]):['未选择辅料'],
    [`材料 ${quoteMoney(row.materialAmount)}`,`加工 ${quoteMoney(row.processingAmount)}`,...(row.processing?.threshold!==null&&row.processing?.threshold!==undefined?[`${quoteRate(row.processing.price)}/㎡；${row.processing.basis}`]:[]),`辅料 ${quoteMoney(row.extraAmount)}`,`每床 ${quoteMoney(row.perPiece)}`,`每㎡ ${quoteFormulaRate(row.total,row.area)?'¥'+quoteFormulaRate(row.total,row.area).text:'待完善'}`],
    [quoteMoney(row.total),...(row.issues.length?['待完善：'+row.issues.join('；')]:[])]
  ]);
}
export function quoteTableHTML(quote){
  const cells=quoteTableRows(quote);
  return `<table class="order-quote-table"><caption>${quoteEscape(quote.company)} · 整单报价清单</caption><thead><tr>${QUOTE_HEADERS.map(text=>`<th scope="col">${quoteEscape(text)}</th>`).join('')}</tr></thead><tbody>${cells.map((row,rowIndex)=>`<tr class="quote-config-row">${row.map((lines,index)=>`<${index===0?'th scope="row"':'td'}>${lines.map(text=>`<span>${quoteEscape(text)}</span>`).join('')}</${index===0?'th':'td'}>`).join('')}</tr><tr class="quote-calculation-row"><td colspan="5"><span>${quoteEscape(quote.rows[rowIndex].name)}计价：${quoteEscape(quotePriceFormula(quote.rows[rowIndex]))}</span></td></tr>`).join('')}</tbody><tfoot><tr><th scope="row" colspan="3"><span>合计金额</span><small>${quoteEscape(quoteOrderSummary(quote)[0])}</small></th><td colspan="2"><span>${quoteMoney(quote.total)}</span><small>${quoteEscape(quoteOrderSummary(quote)[1])}</small></td></tr></tfoot></table>`;
}
function requireCompleteQuote(quote){if(!quote.complete)throw new Error('请先完善全部配置与报价，再确认导出。');}
function quoteCSVCell(value){
  let text=String(value??'');
  // Imported/user names stay literal text when opened in Excel/WPS.
  if(typeof value==='string'&&/^[\s\uFEFF]*[=+\-@]/u.test(text))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
export function quoteCSV(quote){
  requireCompleteQuote(quote);
  const areaThread=quote.rows.some(row=>row.accessories.some(a=>a.group==='thread'&&a.unit==='sqm'));
  const weighted=quote.rows.some(row=>row.processing?.threshold!==null&&row.processing?.threshold!==undefined);
  const rows=[[quote.company,'整单报价清单'],[quote.demoMode?'演示价格，非正式报价':'参考销售报价','报价时间（北京时间）',quote.time,'报价版本',quote.version],[],['配置','长度（米）','宽度（米）','床数','面积（㎡）','层数','用料（表层→底层）','自粘扣规格','自粘扣米数','自粘扣金额（元）','线类型',areaThread?'线计费面积（㎡）':'线计费米数','线金额（元）','材料金额（元）','加工金额（元）','辅料合计（元）','每床报价（元）','每㎡综合报价（元）','本组小计（元）',...(weighted?['加工单价（元/㎡）','加工克重与门槛']:[]),'综合计价算式']];
  for(const row of quote.rows){
    const hook=row.accessories.find(extra=>extra.group==='hook'),thread=row.accessories.find(extra=>extra.group==='thread');
    rows.push([row.name,quoteNumeric(row.length),quoteNumeric(row.width),row.quantity,quoteNumeric(row.area),row.layerCount,row.materials.map(material=>quoteMaterialText(material,row.layerCount)).join('\n'),hook?.name||'未选择',hook?quoteNumeric(hook.quantity):'',hook?quoteAmount(hook.amount):'',thread?.name||'未选择',thread?quoteNumeric(thread.quantity):'',thread?quoteAmount(thread.amount):'',quoteAmount(row.materialAmount),quoteAmount(row.processingAmount),quoteAmount(row.extraAmount),quoteAmount(row.perPiece),quoteFormulaRate(row.total,row.area)?.value??'',quoteAmount(row.total),...(weighted?[quoteNumeric(row.processing?.price),row.processing?.basis||'']:[]),quotePriceFormula(row)]);
  }
  rows.push(['整单合计','','',quote.totalQuantity,quoteNumeric(quote.totalArea),'','','','','','','','','','','','',quoteFormulaRate(quote.total,quote.totalArea)?.value??'',quoteAmount(quote.total),...(weighted?['','']:[]),quoteOrderSummary(quote)[1]],[],['每组综合单价含材料、加工及所选辅料；整单综合均价按总金额÷总面积计算。'],...quote.notes.map(note=>[note]));
  return '\uFEFF'+rows.map(row=>row.map(quoteCSVCell).join(',')).join('\r\n');
}

// Bounded canvases avoid silently clipping a long order at browser pixel limits.
export const QUOTE_IMAGE_LAYOUT={width:1800,maxHeight:2400,margin:48,tableY:208,headerHeight:52,fontSize:22,lineHeight:34,padding:15,maxPages:100};
function quoteWrap(ctx,text,width){
  const result=[];
  for(const paragraph of String(text).split(/\r?\n/)){
    let line='';
    for(const character of paragraph){if(line&&ctx.measureText(line+character).width>width){result.push(line);line='';}line+=character;}
    result.push(line);
  }
  return result;
}
const quoteFont=(size,bold=false)=>`${bold?'600':'400'} ${size}px "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif`;
export function planQuoteImages(quote,ctx){
  requireCompleteQuote(quote);
  const layout=QUOTE_IMAGE_LAYOUT,widths=[235,600,350,305,214];
  ctx.font=quoteFont(layout.fontSize);
  const tableRows=quoteTableRows(quote).flatMap((cells,rowIndex)=>{
    const detail=cells.map((lines,col)=>{ctx.font=quoteFont(layout.fontSize,col===0||col===4);return lines.flatMap(line=>quoteWrap(ctx,line,widths[col]-2*layout.padding));});
    ctx.font=quoteFont(layout.fontSize,true);
    const formula=quoteWrap(ctx,`${quote.rows[rowIndex].name}计价：${quotePriceFormula(quote.rows[rowIndex])}`,layout.width-2*layout.margin-2*layout.padding);
    return [{kind:'configuration',rowIndex,cells:detail},{kind:'calculation',rowIndex,cells:[formula,[],[],[],[]]}];
  });
  ctx.font=quoteFont(22);
  const notes=['每组综合单价含材料、加工及所选辅料。',...quote.notes].flatMap(note=>quoteWrap(ctx,note,layout.width-2*layout.margin));
  const summary=quoteOrderSummary(quote).flatMap(line=>quoteWrap(ctx,line,layout.width-2*layout.margin));
  const footerHeight=170+(notes.length+summary.length)*31,bodyBottom=layout.maxHeight-footerHeight-35;
  const pages=[];
  const addPage=()=>{if(pages.length>=layout.maxPages)throw new Error('本单内容过长，图片超过100页，请改为导出表格，全部配置仍会完整保留。');const page={rows:[],nextY:layout.tableY+layout.headerHeight,widths,notes,summary};pages.push(page);return page;};
  let page=addPage();
  tableRows.forEach(({cells,rowIndex,kind})=>{
    const lineCount=Math.max(...cells.map(lines=>lines.length));let offset=0;
    while(offset<lineCount){
      let capacity=Math.floor((bodyBottom-page.nextY-2*layout.padding)/layout.lineHeight);
      const maxCapacity=Math.floor((bodyBottom-layout.tableY-layout.headerHeight-2*layout.padding)/layout.lineHeight);
      if(capacity<(offset?3:1)||(offset===0&&lineCount>capacity&&lineCount<=maxCapacity&&page.rows.length)){page=addPage();continue;}
      const count=Math.min(lineCount-offset,capacity-(offset?1:0));
      const segment=cells.map(lines=>lines.slice(offset,offset+count));
      if(offset)segment[0].unshift(`第${rowIndex+1}组（续）`);
      const height=Math.max(...segment.map(lines=>lines.length))*layout.lineHeight+2*layout.padding;
      page.rows.push({kind,rowIndex,cells:segment,y:page.nextY,height,continuation:offset>0});page.nextY+=height;offset+=count;
      if(offset<lineCount)page=addPage();
    }
  });
  return pages.map((page,index)=>({...page,width:layout.width,height:Math.ceil(page.nextY+(index===pages.length-1?footerHeight:92)),last:index===pages.length-1}));
}
export function drawQuoteImage(canvas,quote,page,pageIndex,pageCount,logo=null){
  canvas.width=page.width;canvas.height=page.height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('当前浏览器无法生成图片，请使用表格导出。');
  const g=QUOTE_IMAGE_LAYOUT,x=g.margin,tableWidth=g.width-2*x;
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.textBaseline='top';
  const textX=logo&&typeof ctx.drawImage==='function'?x+120:x;
  if(textX!==x)ctx.drawImage(logo,x,37,96,96);
  ctx.fillStyle='#1f3d2b';ctx.font=quoteFont(40,true);ctx.fillText('保温棉被 · 整单报价清单',textX,38);
  ctx.fillStyle='#303336';ctx.font=quoteFont(25,true);ctx.fillText(quote.company,textX,100);
  ctx.font=quoteFont(21);ctx.fillStyle='#656c66';ctx.fillText(`报价时间（北京时间）：${quote.time}   ·   ${quote.version}   ·   第${pageIndex+1}/${pageCount}页`,x,143);
  ctx.fillStyle=quote.demoMode?'#f7ebd4':'#e9eee4';ctx.fillRect(g.width-435,42,385,44);ctx.fillStyle=quote.demoMode?'#825713':'#1f3d2b';ctx.font=quoteFont(24,true);ctx.fillText(quote.demoMode?'演示价格 · 非正式报价':'参考销售报价',g.width-416,49);
  ctx.fillStyle='#1f3d2b';ctx.fillRect(x,g.tableY,tableWidth,g.headerHeight);ctx.fillStyle='#ffffff';ctx.font=quoteFont(21,true);
  let colX=x;QUOTE_HEADERS.forEach((header,col)=>{ctx.fillText(header,colX+g.padding,g.tableY+14);colX+=page.widths[col];});
  for(const row of page.rows){
    if(row.kind==='calculation'){
      ctx.fillStyle='#edf2e9';ctx.fillRect(x,row.y,tableWidth,row.height);ctx.strokeStyle='#d0d3cb';ctx.lineWidth=1;ctx.strokeRect(x,row.y,tableWidth,row.height);
      ctx.fillStyle='#1f3d2b';ctx.font=quoteFont(g.fontSize,true);row.cells[0].forEach((line,index)=>ctx.fillText(line,x+g.padding,row.y+g.padding+index*g.lineHeight));continue;
    }
    ctx.fillStyle=row.rowIndex%2?'#f7f7f4':'#ffffff';ctx.fillRect(x,row.y,tableWidth,row.height);
    colX=x;
    row.cells.forEach((lines,col)=>{
      ctx.strokeStyle='#d0d3cb';ctx.lineWidth=1;ctx.strokeRect(colX,row.y,page.widths[col],row.height);
      ctx.fillStyle=col===4?'#1f3d2b':'#303336';ctx.font=quoteFont(g.fontSize,col===4||col===0);
      lines.forEach((line,lineIndex)=>ctx.fillText(line,colX+g.padding,row.y+g.padding+lineIndex*g.lineHeight));colX+=page.widths[col];
    });
  }
  let y=page.nextY+23;
  if(page.last){
    ctx.fillStyle='#ecece7';ctx.fillRect(x,y-4,tableWidth,64);ctx.fillStyle='#1f3d2b';ctx.font=quoteFont(26,true);ctx.fillText('合计金额',x+16,y+12);
    ctx.textAlign='right';ctx.fillText(quoteMoney(quote.total),g.width-x-16,y+12);ctx.textAlign='left';y+=85;
    ctx.font=quoteFont(21);ctx.fillStyle='#1f3d2b';for(const line of page.summary){ctx.fillText(line,x,y);y+=31;}y+=12;
    ctx.fillStyle='#656c66';for(const note of page.notes){ctx.fillText(note,x,y);y+=31;}
  }else{ctx.font=quoteFont(21);ctx.fillStyle='#656c66';ctx.fillText('本单尚有后续内容；整单合计及报价说明见最后一页。',x,y+8);}
}
function quoteCanvasBlob(canvas){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('图片生成失败，请重试或导出表格。')),'image/png'));}
export async function quoteImageFile(quote,createCanvas,brandLogo=null){
  requireCompleteQuote(quote);
  const canvas=createCanvas(),ctx=canvas.getContext('2d');if(!ctx)throw new Error('当前浏览器无法生成图片，请使用表格导出。');
  const pages=planQuoteImages(quote,ctx),files=[];
  let logo=null;
  try{if(typeof brandLogo?.decode==='function')await brandLogo.decode();if((brandLogo?.naturalWidth??brandLogo?.width)>0&&(brandLogo?.naturalHeight??brandLogo?.height)>0)logo=brandLogo;}catch{/* Text branding remains available if image decoding is unavailable. */}
  for(let index=0;index<pages.length;index++){drawQuoteImage(canvas,quote,pages[index],index,pages.length,logo);files.push({name:`报价清单_${String(index+1).padStart(3,'0')}.png`,blob:await quoteCanvasBlob(canvas)});}
  const prefix=`鑫源鼎丰-整单${quote.demoMode?'演示':''}报价`;
  return files.length===1?{blob:files[0].blob,filename:prefix+'.png',pageCount:1}:{blob:await zipStoredFiles(files),filename:prefix+'-分页图片.zip',pageCount:files.length};
}
export async function zipStoredFiles(files){
  // Small uncompressed ZIP container; PNGs are already compressed. UTF-8 names.
  const encoder=new TextEncoder(),parts=[],directory=[];let offset=0;
  const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
  const record=(size,values)=>{const data=new Uint8Array(size),view=new DataView(data.buffer);for(const [at,value,bytes]of values)bytes===2?view.setUint16(at,value,true):view.setUint32(at,value,true);return data;};
  for(const file of files){
    const data=new Uint8Array(await file.blob.arrayBuffer()),name=encoder.encode(file.name);let crc=0xffffffff;
    for(const byte of data)crc=crcTable[(crc^byte)&255]^(crc>>>8);crc=(crc^0xffffffff)>>>0;
    if(offset+data.length+name.length+30>0xffffffff)throw new Error('图片包过大，请改用表格导出。');
    const local=record(30,[[0,0x04034b50,4],[4,20,2],[6,0x800,2],[10,0,2],[12,0x21,2],[14,crc,4],[18,data.length,4],[22,data.length,4],[26,name.length,2]]);
    const central=record(46,[[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x800,2],[12,0,2],[14,0x21,2],[16,crc,4],[20,data.length,4],[24,data.length,4],[28,name.length,2],[42,offset,4]]);
    parts.push(local,name,data);directory.push(central,name);offset+=local.length+name.length+data.length;
  }
  const directorySize=directory.reduce((sum,part)=>sum+part.length,0),end=record(22,[[0,0x06054b50,4],[8,files.length,2],[10,files.length,2],[12,directorySize,4],[16,offset,4]]);
  return new Blob([...parts,...directory,end],{type:'application/zip'});
}
