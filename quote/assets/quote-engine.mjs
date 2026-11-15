export const units={sqm:"元/㎡",kg:"元/kg",ton:"元/吨",meter:"元/米",roll:"元/卷",piece:"元/床",order:"元/单"};
export const MAX_LAYERS=10000;
export const MAX_ORDER_ITEMS=100;
export const POSITION_MATERIAL_IDS=Object.freeze({outer:Object.freeze(['pe120','waterPeBlack','waterPeWhite','nonwoven','nonwoven400']),inner:Object.freeze(['epe3','spacecotton','pillowCotton','threeDCotton','cotton500','tensionfelt','nonwoven','nonwoven400'])});
const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const positive=v=>finite(v)&&v>0;
const owns=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
export function specificationRules(catalog){return catalog.specifications||{widths:[2,3],minLength:2,maxLength:20};}
export function layerPosition(index,total){return index===0||index===total-1?'outer':'inner';}
export function materialAllowed(material,position){return Boolean(material&&POSITION_MATERIAL_IDS[position]?.includes(material.id)&&material.positions?.includes(position));}
export function materialGsmValues(material){
  if(material.gsmOptions)return [...material.gsmOptions];
  if(!material.gsmRange)return [];
  const {min,max,step=50}=material.gsmRange;
  return Array.from({length:Math.floor((max-min)/step)+1},(_,index)=>min+index*step);
}
export function accessorySelectionIssues(ids,catalog){
  const issues=[];
  if(new Set(ids).size!==ids.length)issues.push('同一辅料不能重复计价');
  for(const group of catalog.accessoryGroups||[])if(ids.filter(id=>group.variantIds.includes(id)).length>1)issues.push(`${group.name}只能选择一种规格`);
  return issues;
}
export function chooseAccessory(config,groupId,variantId,enabled,catalog){
  const group=catalog.accessoryGroups?.find(g=>g.id===groupId);
  if(!group||!group.variantIds.includes(variantId)||!catalog.accessories.some(a=>a.id===variantId)||typeof enabled!=='boolean')throw new Error('辅料规格不在该项目的可选范围内');
  const previous=group.variantIds.find(id=>config.accessories.includes(id))||config.accessoryChoices?.[groupId]||group.defaultVariant;
  const accessories=config.accessories.filter(id=>!group.variantIds.includes(id));
  if(enabled)accessories.push(variantId);
  const accessoryUsages={...(config.accessoryUsages||{})};
  if(catalog.accessories.find(a=>a.id===variantId).usage==='length')for(const id of group.variantIds)delete accessoryUsages[id];
  else if(previous!==variantId&&owns(accessoryUsages,previous))accessoryUsages[variantId]=accessoryUsages[previous];
  return {...config,accessories,accessoryChoices:{...(config.accessoryChoices||{}),[groupId]:variantId},accessoryUsages};
}
export function layerPlacementIssues(layers,catalog){
  const issues=[];
  layers.forEach((layer,index)=>{
    const material=catalog.materials.find(m=>m.id===(catalog.materialAliases?.[layer.materialId]||layer.materialId))||catalog.retiredMaterials?.[layer.materialId],position=layerPosition(index,layers.length);
    if(!materialAllowed(material,position))issues.push(`第${index+1}层${position==='outer'?'为首尾层，请选择清单中的PE面料或无纺布':'为中间层，请选择清单中的珍珠棉、太空棉、再生棉或无纺布'}`);
  });
  return issues;
}
// Preview and apply share this guard: an edit must preserve valid layer roles.
export function editLayers(layers,index,action,catalog,makeId=()=>crypto.randomUUID()){
  if(!Number.isInteger(index)||index<0||index>=layers.length)throw new Error('材料层不存在');
  if(action==='remove'&&layers.length<=1)throw new Error('至少保留一层面料');
  if(action==='duplicate'&&layers.length>=MAX_LAYERS)throw new Error(`单次最多支持${MAX_LAYERS}层`);
  if(action==='up'&&index===0||action==='down'&&index===layers.length-1)throw new Error('已到首层或末层');
  const next=layers.slice();
  if(action==='remove')next.splice(index,1);
  else if(action==='duplicate')next.splice(index+1,0,{...layers[index],...(layers[index].spec?{spec:{...layers[index].spec}}:{})});
  else if(action==='up')[next[index-1],next[index]]=[next[index],next[index-1]];
  else if(action==='down')[next[index+1],next[index]]=[next[index],next[index+1]];
  else throw new Error('不支持的材料层操作');
  const issues=layerPlacementIssues(next,catalog);
  if(issues.length)throw new Error('此操作会让材料进入不允许的层位：'+issues.slice(0,2).join('；'));
  if(action==='duplicate')next[index+1].id=makeId();
  return next;
}
export function resizeLayers(layers,target,materialId,makeId=()=>crypto.randomUUID()){
  if(!Number.isSafeInteger(target)||target<1||target>MAX_LAYERS)throw new Error(`层数需为1—${MAX_LAYERS}之间的整数`);
  if(layers.length===1&&target>1){
    const middle=Array.from({length:target-2},()=>({id:makeId(),materialId}));
    return [layers[0],...middle,{...layers[0],id:makeId(),...(layers[0].spec?{spec:{...layers[0].spec}}:{})}];
  }
  if(target>=layers.length){
    const split=layers.length>=2?layers.length-1:layers.length;
    const added=Array.from({length:target-layers.length},()=>({id:makeId(),materialId}));
    return [...layers.slice(0,split),...added,...layers.slice(split)];
  }
  return target===1?[layers[0]]:[...layers.slice(0,target-1),layers[layers.length-1]];
}
export function resolveMaterial(layer,catalog){
  const base=catalog.materials.find(m=>m.id===(catalog.materialAliases?.[layer.materialId]||layer.materialId))||catalog.retiredMaterials?.[layer.materialId];
  if(!base)return null;
  const input=layer.spec&&typeof layer.spec==='object'&&!Array.isArray(layer.spec)?layer.spec:{};
  const spec={},specIssues=[];
  const gsm=base.gsmOptions||base.gsmRange?(owns(input,'gsm')?input.gsm:base.gsm):base.gsm;
  const thicknessMm=base.thicknessRange||base.thicknessOptions?(owns(input,'thicknessMm')?input.thicknessMm:base.thicknessMm):base.thicknessMm;
  const colorName=base.colors?(owns(input,'color')?input.color:base.defaultColor):null;
  if(base.gsmOptions){spec.gsm=gsm;if(!base.gsmOptions.includes(gsm))specIssues.push(`克重请选择${base.gsmOptions.join(' / ')}g/㎡`);}
  if(base.gsmRange){spec.gsm=gsm;if(!materialGsmValues(base).includes(gsm))specIssues.push(`克重请在${base.gsmRange.min}—${base.gsmRange.max}g/㎡内按每${base.gsmRange.step||50}g一档选择`);}
  if(base.thicknessRange){spec.thicknessMm=thicknessMm;if(!positive(thicknessMm)||thicknessMm<base.thicknessRange.min||thicknessMm>base.thicknessRange.max)specIssues.push(`厚度需在${base.thicknessRange.min}—${base.thicknessRange.max}mm之间`);}
  if(base.thicknessOptions){spec.thicknessMm=thicknessMm;if(!base.thicknessOptions.includes(thicknessMm))specIssues.push('此珍珠棉厚度已取消或尚未定价，请选择已有报价的厚度');}
  if(base.colors){spec.color=colorName;if(!base.colors.includes(colorName))specIssues.push('颜色请选择清单中的可选颜色');}
  let price=base.price,pricingNote='',quoteIssue='',priceFields={};
  if(Array.isArray(base.variantQuotes)){
    // Managed prices are exact specifications. Never interpolate a missing,
    // disabled or differently colored quote from another specification.
    const selectedSpec=base.thicknessRange||base.thicknessOptions?thicknessMm:gsm;
    const quote=base.variantQuotes.find(q=>q.spec===selectedSpec&&(q.color||'')===(colorName||''));
    quoteIssue=!quote?'该规格尚无生效销售报价':!quote.enabled?'该规格已停用，请更换材料或规格':quote.reason||(!quote.available?'该规格销售报价待确认':'');
    price=quote&&!quoteIssue?quote.price:null;
    priceFields={unit:quote?.unit||base.unit,gsm:quote?.gsm??gsm,gsmConfirmed:quote?.gsmConfirmed===true,rollWidth:quote?.rollWidth??null,rollLength:quote?.rollLength??null,priceIsDemo:catalog.demoMode===true};
    pricingNote=quoteIssue||'按后台当前生效版本的具体规格与颜色计价，不使用比例推算。';
  }else if(catalog.demoMode===true&&base.demoScaling){
    const value=base.demoScaling.field==='gsm'?gsm:thicknessMm;
    price=positive(value)&&finite(base.price)?base.price*value/base.demoScaling.base:null;
    pricingNote=`演示单价按${base.demoScaling.field==='gsm'?'克重':'厚度'}相对基准线性折算，实际规格价差待确认。`;
  }else if(catalog.demoMode!==true&&base.priceIsDemo){
    price=null;pricingNote='此规格的正式销售报价待确认，不能使用演示价格。';
  }
  if(base.retired){price=null;quoteIssue='此材料已拆分，请重新选择枕芯棉或纯三维棉；未自动替换材料或单价。';}
  const prefix=base.thicknessRange||base.thicknessOptions?(positive(thicknessMm)?`${thicknessMm}mm `:'厚度待确认 '):(base.gsmOptions||base.gsmRange)?(positive(gsm)?`${gsm}g `:'克重待确认 '):'';
  const color=base.colors&&base.colors.includes(colorName)?(catalog.colorSwatches?.[colorName]||base.color):base.color;
  return {...base,familyName:base.name,name:prefix+(colorName&&base.colors?.includes(colorName)?colorName+' ':'')+base.name,gsm,thicknessMm,colorName,color,...priceFields,price,spec,specIssues,quoteIssue,pricingNote,variantKey:[base.id,gsm??'',thicknessMm??'',colorName??''].join(':')};
}
export function unitPricePerSqm(m,{allowAssumedGsm=false}={}){
  if(!finite(m.price))return {value:null,reason:'对外销售单价待确认'};
  if(m.unit==='sqm')return {value:m.price,reason:'',formula:`${m.price} 元/㎡`};
  if(m.unit==='kg'||m.unit==='ton'){
    if(!positive(m.gsm)||(!m.gsmConfirmed&&!allowAssumedGsm))return {value:null,reason:'按重量换算前需确认每平方米克重'};
    const divisor=m.unit==='kg'?1000:1000000;
    return {value:m.price*m.gsm/divisor,reason:'',formula:`${m.price} ${units[m.unit]} × ${m.gsm} g/㎡ ÷ ${divisor}`};
  }
  if(m.unit==='meter')return positive(m.rollWidth)?{value:m.price/m.rollWidth,reason:'',formula:`${m.price} 元/米 ÷ ${m.rollWidth}m门幅`}:{value:null,reason:'按延米换算前需确认门幅宽度'};
  if(m.unit==='roll')return positive(m.rollWidth)&&positive(m.rollLength)?{value:m.price/(m.rollWidth*m.rollLength),reason:'',formula:`${m.price} 元/卷 ÷ (${m.rollWidth}m × ${m.rollLength}m)`}:{value:null,reason:'按卷换算前需确认卷宽与卷长'};
  return {value:null,reason:'此材料的计价单位尚未支持，请核实'};
}
export function processingForLayers(rows,proc){
  if(proc.kind!=='weight-tiers')return {price:proc.price,unit:proc.unit,reason:proc.confirmed===false?'加工报价待确认':'',basis:'按当前生效加工单价计费',totalGsm:null,threshold:null};
  let totalGsm=0,space=0,recycled=0,excludedEpe=0;
  for(const row of rows){
    const m=row.material;
    if(!m)return {price:null,unit:'sqm',reason:'加工克重待核实：存在未选择的材料',basis:'',totalGsm:null,threshold:null};
    if(m.id==='epe3'){excludedEpe++;continue;}
    if(!positive(m.gsm)||m.specIssues.length)return {price:null,unit:'sqm',reason:'加工克重待核实：请核对每层材料规格',basis:'',totalGsm:null,threshold:null};
    totalGsm+=m.gsm;
    if(['pillowCotton','threeDCotton','spacecotton'].includes(m.id))space+=m.gsm;
    if(m.id==='cotton500')recycled+=m.gsm;
  }
  const category=space>recycled?'space':recycled>space?'recycled':'other',threshold=proc.thresholds?.[category];
  if(!positive(threshold))return {price:null,unit:'sqm',reason:'加工克重门槛待确认',basis:'',totalGsm,threshold:null};
  const heavy=totalGsm>threshold,price=heavy?proc.heavyPrice:proc.price;
  const confirmed=heavy?proc.heavyConfirmed:proc.confirmed;
  const name=category==='space'?'太空棉':category==='recycled'?'再生棉':space>0&&space===recycled?'两类棉等重，按其它材料':'其它材料';
  const basis=`整床累计${totalGsm}g/㎡${excludedEpe?'（珍珠棉不计）':''}；按${name}${threshold}g/㎡门槛，${heavy?'超重':'标准'}加工费`;
  return {price,unit:'sqm',reason:!finite(price)||confirmed===false?'加工报价待确认':'',basis,totalGsm,threshold,category,heavy,spaceGsm:space,recycledGsm:recycled,excludedEpe};
}
export function calculate(config,catalog,{includeOrderProcessing=true}={}){
  const issues=[],w=config.width,l=config.length,q=config.quantity,rules=specificationRules(catalog),dimensionIssues=[];
  if(!rules.widths.includes(w))dimensionIssues.push('成品宽度请选择2米或3米');
  if(!positive(l)||l<rules.minLength||l>rules.maxLength)dimensionIssues.push(`成品长度需在${rules.minLength}—${rules.maxLength}米之间，可填小数`);
  if(!Number.isSafeInteger(q)||q<1||q>1e7)dimensionIssues.push('床数需为1—10000000之间的整数');
  const dimensions=dimensionIssues.length===0,pieceArea=dimensions?w*l:null,totalArea=dimensions?pieceArea*q:null;
  issues.push(...dimensionIssues);
  if(!config.layers.length)issues.push('请至少选择一层材料');
  if(config.layers.length>MAX_LAYERS)issues.push(`当前单次试算最多支持${MAX_LAYERS}层`);
  const layerRows=config.layers.map((layer,index)=>{
    const material=resolveMaterial(layer,catalog),position=layerPosition(index,config.layers.length);
    if(!material){issues.push(`第${index+1}层材料待确认`);return {layer,index,material:null,rate:null,amount:null,reason:'材料不存在',position};}
    const rowIssues=[...material.specIssues,...(material.quoteIssue?[material.quoteIssue]:[])];
    if(!materialAllowed(material,position))rowIssues.push(`${material.familyName}按材料清单${position==='outer'?'仅用于中间层':'仅用于首尾层'}，请更换或调序`);
    const rate=rowIssues.length?{value:null,reason:rowIssues.join('；')}:unitPricePerSqm(material,{allowAssumedGsm:catalog.demoMode===true});
    if(rate.value===null)issues.push(`第${index+1}层：${rate.reason}`);
    return {layer,index,material,rate:rate.value,amount:totalArea!==null&&rate.value!==null?totalArea*rate.value:null,reason:rate.reason,formula:rate.formula,position};
  });
  const materialRate=layerRows.length&&layerRows.every(r=>r.rate!==null)?layerRows.reduce((s,r)=>s+r.rate,0):null;
  const materialAmount=totalArea!==null&&materialRate!==null?materialRate*totalArea:null;
  const accessoryIssues=accessorySelectionIssues(config.accessories,catalog);
  issues.push(...accessoryIssues);
  const extraRows=config.accessories.map(id=>{
    const accessory=catalog.accessories.find(a=>a.id===id);
    if(!accessory){issues.push('辅料项目待确认');return {id,accessory:null,quantity:null,amount:null};}
    let qty=null;
    const perPiece=accessory.usage==='length'?l:config.accessoryUsages?.[id];
    if(accessory.usage==='manualMetersPerPiece'&&(!positive(perPiece)||perPiece>10000))issues.push(`${accessory.name}：请填写每床用量（米），不自动按周长估算`);
    if(dimensions){
      if(accessory.usage==='perimeter')qty=2*(l+w)*q;
      else if(accessory.usage==='area')qty=totalArea;
      else if(accessory.usage==='pieces')qty=q;
      else if(accessory.usage==='order')qty=1;
      else if(accessory.usage==='length')qty=l*q;
      else if(accessory.usage==='manualMetersPerPiece'&&positive(perPiece)&&perPiece<=10000)qty=perPiece*q;
    }
    const price=catalog.demoMode!==true&&accessory.priceIsDemo?null:accessory.price;
    if(!finite(price))issues.push(`${accessory.name}：对外报价待确认`);
    return {id,accessory,quantity:qty,perPiece:accessory.usage==='area'?pieceArea:accessory.usage==='manualMetersPerPiece'||accessory.usage==='length'?perPiece:null,amount:qty!==null&&finite(price)?qty*price:null};
  });
  const extraAmount=!accessoryIssues.length&&extraRows.every(r=>r.amount!==null)?extraRows.reduce((s,r)=>s+r.amount,0):null;
  let processingAmount=null;const proc=processingForLayers(layerRows,catalog.processing);
  if(!finite(proc.price)||(catalog.demoMode!==true&&proc.reason))issues.push(proc.reason||'加工报价待确认');
  else if(dimensions){if(proc.unit==='sqm')processingAmount=proc.price*totalArea;else if(proc.unit==='piece')processingAmount=proc.price*q;else if(proc.unit==='order')processingAmount=includeOrderProcessing?proc.price:0;else issues.push('加工报价单位待核实');}
  const complete=dimensions&&config.layers.length>0&&config.layers.length<=MAX_LAYERS&&materialAmount!==null&&extraAmount!==null&&processingAmount!==null;
  const total=complete?materialAmount+extraAmount+processingAmount:null;
  const weightKnown=layerRows.length>0&&layerRows.every(r=>r.material&&positive(r.material.gsm)&&r.material.gsmConfirmed);
  const totalWeight=dimensions&&weightKnown?layerRows.reduce((s,r)=>s+r.material.gsm,0)*totalArea/1000:null;
  return {pieceArea,totalArea,layerRows,materialRate,materialAmount,extraRows,extraAmount,processingAmount,processing:proc,total,perPiece:total!==null?total/q:null,perSqm:total!==null?total/totalArea:null,totalWeight,dimensionIssues,issues:[...new Set(issues)]};
}
export function validConfiguration(raw,catalog){
  if(!raw||raw.schemaVersion!==1||!Array.isArray(raw.layers)||raw.layers.length<1||raw.layers.length>MAX_LAYERS||!Array.isArray(raw.accessories))throw new Error('配置格式不正确，需保留至少1层材料');
  const n=v=>v===null?null:typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
  const layers=raw.layers.map((x,i)=>{
    if(!x||!catalog.materials.some(m=>m.id===(catalog.materialAliases?.[x.materialId]||x.materialId))&&!catalog.retiredMaterials?.[x.materialId])throw new Error(`第${i+1}层材料已更新，请重新选择`);
    if(x.spec!==undefined&&(!x.spec||typeof x.spec!=='object'||Array.isArray(x.spec)))throw new Error(`第${i+1}层规格格式不正确`);
    const material=resolveMaterial(x,catalog);
    if(material.specIssues.length&&!knownRetiredSelection(x,catalog))throw new Error(`第${i+1}层：${material.specIssues.join('；')}`);
    return {id:crypto.randomUUID(),materialId:material.id,spec:{...material.spec}};
  });
  const placementIssues=layerPlacementIssues(layers,catalog);
  if(placementIssues.length)throw new Error('配置层位不符合选料规则：'+placementIssues.slice(0,2).join('；'));
  const retired=raw.accessories.filter(id=>owns(catalog.retiredAccessories||{},id));
  if(retired.length)throw new Error('旧配置含已替换的演示辅料：'+retired.map(id=>catalog.retiredAccessories[id]).join('、')+'。请按新材料清单重新选择，未自动删除或按零计价。');
  const accessories=[...new Set(raw.accessories.filter(id=>catalog.accessories.some(a=>a.id===id)))];
  const groupIssues=accessorySelectionIssues(accessories,catalog);
  if(groupIssues.length)throw new Error('旧配置需重新选择辅料：'+groupIssues.join('；')+'，未自动删项或修改金额');
  const accessoryChoices={};
  for(const group of catalog.accessoryGroups||[]){
    const selected=group.variantIds.find(id=>accessories.includes(id));
    accessoryChoices[group.id]=selected||(group.variantIds.includes(raw.accessoryChoices?.[group.id])?raw.accessoryChoices[group.id]:group.defaultVariant);
  }
  const accessoryUsages={};
  for(const id of accessories)if(catalog.accessories.find(a=>a.id===id).usage==='manualMetersPerPiece')accessoryUsages[id]=positive(raw.accessoryUsages?.[id])&&raw.accessoryUsages[id]<=10000?raw.accessoryUsages[id]:null;
  const length=n(raw.length),rules=specificationRules(catalog);
  return {schemaVersion:1,width:rules.widths.includes(raw.width)?raw.width:null,length:length!==null&&length>=rules.minLength&&length<=rules.maxLength?length:null,quantity:Number.isSafeInteger(raw.quantity)&&raw.quantity>0&&raw.quantity<=1e7?raw.quantity:null,layers,accessories,accessoryChoices,accessoryUsages};
}

function knownRetiredSelection(layer,catalog){
  const rule=catalog.retiredSelectionRules?.[layer.materialId];if(!rule)return false;
  const spec=layer.spec||{},gsm=spec.gsm??rule.gsm,thickness=spec.thicknessMm??rule.thicknessMm,color=spec.color??rule.defaultColor;
  const grams=rule.gsmOptions?rule.gsmOptions.includes(gsm):rule.gsmRange?materialGsmValues(rule).includes(gsm):true;
  const thick=rule.thicknessRange?positive(thickness)&&thickness>=rule.thicknessRange.min&&thickness<=rule.thicknessRange.max:true;
  return grams&&thick&&(!rule.colors||rule.colors.includes(color));
}


// Each configuration is independent. Order totals sum the displayed cents.
const centFormatter=new Intl.NumberFormat('en-US',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2});
const moneyCents=value=>{
  if(!finite(value))return null;
  const cents=Math.round(Number(centFormatter.format(value))*100);
  return Number.isSafeInteger(cents)?cents:null;
};
export function calculateOrder(order,catalog){
  const empty={rows:[],total:null,totalArea:null,totalQuantity:null,completeCount:0,issues:['整单需包含1—100组有效配置']};
  if(!order||order.schemaVersion!==2||!Array.isArray(order.items)||!order.items.length||order.items.length>MAX_ORDER_ITEMS)return empty;
  const rows=order.items.map((item,index)=>{
    const name=typeof item.name==='string'&&item.name.trim()?item.name.trim():`配置${index+1}`;
    if(!item.configuration||!Array.isArray(item.configuration.layers)||!Array.isArray(item.configuration.accessories))return {item,index,name,result:{total:null,totalArea:null,issues:['配置格式不正确']}};
    const result=calculate(item.configuration,catalog,{includeOrderProcessing:index===0});
    const cents=moneyCents(result.total);
    if(result.total!==null&&cents===null){result.total=null;result.perPiece=null;result.perSqm=null;result.issues.push('该配置金额超出可精确试算范围');}
    else if(cents!==null){result.total=cents/100;result.perPiece=result.total/item.configuration.quantity;result.perSqm=result.total/result.totalArea;}
    return {item,index,name,result};
  });
  const issues=rows.flatMap(row=>row.result.issues.map(issue=>`${row.name}：${issue}`));
  const completeCount=rows.filter(row=>row.result.total!==null).length;
  const cents=completeCount===rows.length?rows.reduce((sum,row)=>sum+moneyCents(row.result.total),0):null;
  const total=cents!==null&&Number.isSafeInteger(cents)?cents/100:null;
  if(cents!==null&&total===null)issues.push('整单金额超出可精确试算范围');
  const totalArea=rows.every(row=>row.result.totalArea!==null)?rows.reduce((sum,row)=>sum+row.result.totalArea,0):null;
  const totalQuantity=rows.every(row=>Number.isSafeInteger(row.item.configuration?.quantity)&&row.item.configuration.quantity>0&&row.item.configuration.quantity<=1e7)?rows.reduce((sum,row)=>sum+row.item.configuration.quantity,0):null;
  return {rows,total,totalArea,totalQuantity,completeCount,issues};
}
export function cloneConfiguration(config,makeId=()=>crypto.randomUUID()){
  const cloned=structuredClone(config);
  cloned.layers=cloned.layers.map(layer=>({...layer,id:makeId()}));
  return cloned;
}
export function validOrder(raw,catalog){
  let input=raw?.order||raw?.configuration||raw;
  if(input?.schemaVersion===1&&Array.isArray(input.layers))input={schemaVersion:2,items:[{id:'legacy',name:'配置1',configuration:input}],activeItemId:'legacy'};
  if(!input||input.schemaVersion!==2||!Array.isArray(input.items)||input.items.length<1||input.items.length>MAX_ORDER_ITEMS)throw new Error(`整单格式不正确，需包含1—${MAX_ORDER_ITEMS}组配置`);
  const activeIndex=input.items.findIndex(item=>item?.id===input.activeItemId);
  const items=input.items.map((item,index)=>{
    if(!item||typeof item!=='object')throw new Error(`配置${index+1}格式不正确`);
    const name=typeof item.name==='string'&&item.name.trim()?item.name.trim().slice(0,60):`配置${index+1}`;
    let configuration;
    try{configuration=validConfiguration(item.configuration,catalog);}catch(error){throw new Error(`${name}：${error.message}`);}
    return {id:crypto.randomUUID(),name,configuration};
  });
  return {schemaVersion:2,items,activeItemId:items[activeIndex<0?0:activeIndex].id};
}
