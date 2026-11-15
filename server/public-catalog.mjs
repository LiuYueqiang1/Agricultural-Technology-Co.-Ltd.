// Explicit customer projection. Runtime price books are never stored in Git.
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value || {}, key)).map(key => [key, value[key]]));
const materialKeys = ['id','name','category','positions','description','gsm','gsmRange','gsmOptions','gsmConfirmed','colors','defaultColor','thicknessMm','price','priceIsDemo','unit','rollWidth','rollLength','color','thicknessOptions','selectable'];
const variantKeys = ['spec','color','unit','price','gsm','gsmConfirmed','rollWidth','rollLength','enabled','available','reason'];
const accessoryKeys = ['id','name','description','unit','price','priceIsDemo','usage'];
const descriptor = material => ({...pick(material, materialKeys), price: null, priceIsDemo: false, variantQuotes: []});

export function publicCatalog(input) {
  if (!input || input.demoMode !== false || input.priceSource?.kind !== 'managed-active' || input.priceSource?.mode !== 'real' || input.priceSource?.hasActive !== true || !Number.isSafeInteger(input.priceSource.version) || input.priceSource.version < 1 || typeof input.priceSource.token !== 'string' || !input.priceSource.token.startsWith('real:') || !Number.isFinite(Date.parse(input.priceSource.activatedAt)) || !Array.isArray(input.materials) || !input.materials.length || input.materials.length > 100 || !Array.isArray(input.accessories) || input.accessories.length > 100 || !input.processing) {
    throw new Error('正式生效销售目录不完整');
  }
  const result = pick(input, ['schemaVersion','version','updatedAt','company','specifications','colorSwatches','accessoryGroups','catalogRevision','catalogPatch','materialAliases','retiredSelectionRules']);
  result.demoMode = false;
  result.materials = input.materials.map(material => ({...descriptor(material), variantQuotes: (material.variantQuotes || []).map(variant => pick(variant, variantKeys))}));
  result.accessories = input.accessories.map(accessory => ({...pick(accessory, accessoryKeys), priceIsDemo: false}));
  result.retiredMaterials = Object.fromEntries(Object.entries(input.retiredMaterials || {}).map(([key, value]) => [key, descriptor(value)]));
  result.retiredAccessories = Object.fromEntries(Object.entries(input.retiredAccessories || {}).map(([key, value]) => [key, {...pick(value, accessoryKeys), price: null, priceIsDemo: false}]));
  result.processing = pick(input.processing, ['kind','unit','price','confirmed','heavyPrice','heavyConfirmed','thresholds','epeWeight','note']);
  result.priceSource = pick(input.priceSource, ['schemaVersion','kind','mode','version','activatedAt','token','hasActive','label']);
  result.terms = pick(input.terms, ['tax','shipping','validity']);
  for (const material of result.materials) for (const variant of material.variantQuotes) {
    if (variant.price !== null && (typeof variant.price !== 'number' || !Number.isFinite(variant.price) || variant.price < 0)) throw new Error('销售单价格式不正确');
  }
  return result;
}
