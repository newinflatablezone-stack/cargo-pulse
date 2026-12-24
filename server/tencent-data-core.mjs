import { createHash, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Keep the data service self-contained: the live deployer copies this file
// into the runtime and does not copy newly added helper modules. The browser
// copy lives in server/customer-info.mjs and must stay behavior-identical.
function customerEmailPattern() {
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
}
function customerPhonePattern() {
  return /(?:\+|00)?\d[\d\s().-]{5,}\d/g;
}
export function extractCustomerContacts(value) {
  const text = String(value || '');
  const emails = [...new Set((text.match(customerEmailPattern()) || []).map(item => item.toLowerCase()))];
  const phones = new Set();
  for (const raw of text.match(customerPhonePattern()) || []) {
    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.length < 7 || digits.length > 15) continue;
    phones.add(digits);
    if (digits.length === 13 && digits.startsWith('86')) phones.add(digits.slice(2));
    if (digits.length === 11 && digits.startsWith('1')) phones.add(digits.slice(1));
  }
  return { emails, phones: [...phones] };
}
const CUSTOMER_STREET = /\b(?:st|street|rd|ave|road|blvd|dr|drive|lane|apt|unit|zip)\b|po\s*box|路|街|道|号|巷|弄|区|市|省|县|镇|村|大厦|室|座/i;
function customerAddressRemainder(value) {
  return String(value || '').replace(customerEmailPattern(), ' ').replace(customerPhonePattern(), ' ').replace(/\s+/g, ' ').trim();
}
export function customerInfoReminder(value) {
  const contact = extractCustomerContacts(value);
  const remainder = customerAddressRemainder(value);
  const address = remainder.length >= 4 && (/\d/.test(remainder) || /[\u3400-\u9fff]/.test(remainder) || CUSTOMER_STREET.test(remainder));
  const missing = [];
  if (!address) missing.push('地址');
  if (!contact.emails.length) missing.push('邮箱');
  if (!contact.phones.length) missing.push('电话');
  return missing.length ? `客户信息还缺少：${missing.join('、')}` : '';
}

// Browser copy lives in product-name.mjs and must stay behavior-identical.
// The live deployer installs this core file directly and does not copy that module.
const PRODUCT_NAME_HAN = /\p{Script=Han}/u;
const PRODUCT_NAME_ALLOWED = /^[\p{Script=Han}\p{Script=Latin}\p{Nd}\p{P}\s+＋×]+$/u;
export const PRODUCT_NAME_RULE = '产品名称须含中文，可搭配英文、数字和标点';
export function productNameReminder(value) {
  const name = String(value ?? '').trim();
  if (!PRODUCT_NAME_HAN.test(name) || !PRODUCT_NAME_ALLOWED.test(name)) return PRODUCT_NAME_RULE;
  return '';
}

// Keep the data service self-contained: older production deployers install
// this core file directly and may not yet copy newly added helper modules.
const normalizeDestination = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g, ' ').trim().replace(/\s+/g, ' ');
const MAINSTREAM_DESTINATION_ALIASES = new Map([
  ['美国',['美国','美國','us','usa','u.s.','u.s.a.','united states','united states of america']],['加拿大',['加拿大','canada']],['墨西哥',['墨西哥','mexico','méxico']],['澳大利亚',['澳大利亚','澳洲','australia']],['英国',['英国','英國','uk','u.k.','united kingdom','great britain','england','scotland','wales','northern ireland']],['法国',['法国','法國','france']],['德国',['德国','德國','germany','deutschland']],['荷兰',['荷兰','荷蘭','netherlands','holland']],['比利时',['比利时','比利時','belgium']],['卢森堡',['卢森堡','盧森堡','luxembourg']],['爱尔兰',['爱尔兰','愛爾蘭','ireland']],['瑞士',['瑞士','switzerland']],['奥地利',['奥地利','奧地利','austria']],['意大利',['意大利','义大利','義大利','italy']],['西班牙',['西班牙','spain']],['葡萄牙',['葡萄牙','portugal']],['丹麦',['丹麦','丹麥','denmark']],['瑞典',['瑞典','sweden']],['挪威',['挪威','norway']],['芬兰',['芬兰','芬蘭','finland']],['冰岛',['冰岛','冰島','iceland']],['日本',['日本','japan']],['新加坡',['新加坡','singapore']],['新西兰',['新西兰','新西蘭','纽西兰','紐西蘭','new zealand']],['韩国',['韩国','韓國','南韩','南韓','south korea','republic of korea','korea republic of']]
].flatMap(([name, aliases]) => aliases.map(alias => [normalizeDestination(alias), name])));
const classifyDestination = value => {
  const input = String(value || '').trim(), canonical = MAINSTREAM_DESTINATION_ALIASES.get(normalizeDestination(input)) || null;
  return { input, canonical, mainstream: Boolean(canonical), risk: input && !canonical ? 'non_mainstream' : input ? 'mainstream' : 'unknown' };
};

export const TABLES = [
  'profiles', 'app_settings', 'partners', 'orders', 'order_events', 'order_images', 'order_issues', 'order_issue_reads',
  'shopify_order_intake', 'order_factories', 'order_shipments', 'order_shipment_events', 'internal_resource_tables',
  'tickets', 'ticket_messages', 'ticket_attachments', 'ticket_history',
  'ticket_notifications', 'ticket_reminder_logs', 'push_subscriptions', 'push_delivery_logs'
];

// Retain historical rows for backup/recovery, but expose no application API.
const RETIRED_FEATURE_TABLES = new Set(['tickets', 'ticket_messages', 'ticket_attachments', 'ticket_history', 'ticket_notifications', 'ticket_reminder_logs', 'push_subscriptions', 'push_delivery_logs']);

const PUBLIC_RPC = new Set(['lookup_customer_tracking']);
const SUPERVISOR_EMAIL = '505863160@qq.com';
const OLD_FACTORY_NAME = '茄果';
const FACTORY_NAME = '茹果';
const FACTORY_TABLES = new Set(['orders','order_factories','partners','order_issues','internal_resource_tables']);

function correctedFactoryName(value) {
  if (typeof value !== 'string' || !value.includes(OLD_FACTORY_NAME)) return value;
  return value.split('、').map(name=>name.trim()===OLD_FACTORY_NAME?FACTORY_NAME:name).join('、');
}

function correctedFactoryWorkbook(workbook) {
  if (!workbook || typeof workbook!=='object') return workbook;
  const headers = Array.isArray(workbook.headers) ? workbook.headers : [];
  const columns = new Set(headers.flatMap((name,index)=>/(?:工厂|厂家)(?:名称)?$/.test(String(name).trim())?[index]:[]));
  let changed = false;
  const rows = Array.isArray(workbook.rows) ? workbook.rows.map(row=>{
    if (Array.isArray(row)) {
      const next = row.map((value,index)=>columns.has(index)?correctedFactoryName(value):value);
      if (next.some((value,index)=>value!==row[index])) { changed=true; return next; }
    } else if (row?.__cargo_pulse_resource_meta__) {
      const next = correctedFactoryWorkbook(row);
      if (next!==row) { changed=true; return next; }
    }
    return row;
  }) : workbook.rows;
  const sheets = Array.isArray(workbook.sheets) ? workbook.sheets.map(sheet=>{
    const next = correctedFactoryWorkbook(sheet);
    if (next!==sheet) changed = true;
    return next;
  }) : workbook.sheets;
  return changed ? {...workbook, ...(rows ? {rows} : {}), ...(sheets ? {sheets} : {})} : workbook;
}

function correctedFactoryRecord(table, row) {
  if (table==='internal_resource_tables') return correctedFactoryWorkbook(row);
  if (table==='orders' && Array.isArray(row.products) && row.products.some(product=>correctedFactoryName(product?.factory_name)!==product?.factory_name)) {
    row={...row,products:row.products.map(product=>product?.factory_name?{...product,factory_name:correctedFactoryName(product.factory_name)}:product)};
  }
  const key = table==='partners' && row.kind==='factory' ? 'name'
    : table==='order_issues' && row.category==='after_sales' ? 'factory'
    : ['orders','order_factories'].includes(table) ? 'factory_name' : null;
  if (!key) return row;
  const value=correctedFactoryName(row[key]);
  return value===row[key]?row:{...row,[key]:value};
}
const CUSTOMER_OWNERS = {Ella:'sales@inflatable-zone.com', Sherry:'sherry@inflatable-zone.com', Demi:'demi@inflatable-zone.com', Rayna:'rayna@inflatable-zone.com'};
const CUSTOMER_SOURCES = new Set(['询盘','下单未付','电话','AI','其他']);
const CUSTOMER_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const CUSTOMER_EMAIL_LIMIT = 25;
const isMark = value => String(value??'').trim().toLowerCase()==='mark';
// Imported dates are already local. Convert UTC timestamps to the displayed Singapore day.
const CUSTOMER_TIME = "CASE WHEN length(created_at)=10 THEN '' ELSE strftime('%H:%M:%f',created_at,'+8 hours') END";
const CUSTOMER_DAY = "date(created_at, '+8 hours')";
const customerNameKey = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const customerEntryTime = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Singapore',dateStyle:'short',timeStyle:'short'});
function customerEntryLabel(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return '录入于 '+value;
  const timestamp=Date.parse(value);
  return Number.isFinite(timestamp)?'录入于 '+customerEntryTime.format(timestamp):'录入日期未记录';
}
const orderNumberKey = value => String(value || '').trim().replace(/^#\s*/, '').toLowerCase();
// 2026-11-01 00:00 in the ERP's UTC+8 business timezone.
export const SHOPIFY_IMPORT_START = '2026-10-31T16:00:00Z';

export function shopifySyncEligible(order) {
  if (order?.requiresShipping === false || order?.displayFinancialStatus === 'REFUNDED') return false;
  const created = Date.parse(order?.createdAt);
  return Number.isFinite(created) && created >= Date.parse(SHOPIFY_IMPORT_START);
}
const SALES_SUPPLEMENT = 'sales_supplement';
const FOLLOWER_CREATE = 'follower_create';
const BUILTIN_FOLLOWER_FACTORIES = new Set(['库存', '海外仓']);
const SALESPERSON_DRAFT = 'salesperson_draft';
const draftImageOwner = path => /\/product-image-draft-([A-Za-z0-9-]+?)--/.exec(String(path || ''))?.[1];
const SALESPERSON_NAMES = ['Ella', 'Sherry', 'Demi', 'Rayna'];
const WORKMANSHIP = new Set(['车缝','高温','车缝+高温','待工厂确认']);
const SALES_SHIPPING = new Set(['domestic_sea', 'domestic_express', 'other']);
const ORDER_SHIPPING_MODES = new Set(['domestic_sea', 'domestic_express', 'domestic_sea_port', 'air_freight', 'overseas_warehouse']);
const present = value => Array.isArray(value) ? value.length > 0 : typeof value === 'number' ? Number.isFinite(value) : value != null && String(value).trim() !== '';
const httpsUrls = value => {
  const list = Array.isArray(value) ? value : String(value || '').split(/\s+/);
  const urls = [...new Set(list.map(item => String(item || '').trim()).filter(Boolean))];
  if (urls.length > 100 || urls.some(url => { try { return new URL(url).protocol !== 'https:'; } catch { return true; } })) return null;
  return urls;
};

function productOrderSummary(products) {
  const joined = key => [...new Set(products.map(product=>product[key]).filter(Boolean))].join(' / ');
  const quantity = products.reduce((sum,product)=>sum+(product.quantity || 0),0);
  return {
    products, product_name:joined('product_name'), size:joined('size'), quantity:quantity || null,
    blower:joined('blower'), shopify_image_urls:[...new Set(products.flatMap(product=>product.image_urls || []))]
  };
}

function orderProductKeys(order, products) {
  const occurrences = new Map();
  return products.map(product => {
    const fingerprint = product === order ? 'legacy' : createHash('sha256')
      .update(json([product.product_name, product.size, product.requirements])).digest('hex');
    const occurrence = (occurrences.get(fingerprint) || 0) + 1;
    occurrences.set(fingerprint, occurrence);
    const fallback = `${fingerprint}:${occurrence}`;
    const key = product.product_id ? 'id:'+product.product_id : fallback;
    return { key, fallback };
  });
}

const EQUIPMENT_MODELS = [
  { id:'blower-500', type:'风机', watts:'500', label:'500W 风机', price:780 },
  { id:'blower-680', type:'风机', watts:'680', label:'680W 风机', price:840 },
  { id:'blower-750', type:'风机', watts:'750', label:'750W 风机', price:900 },
  { id:'blower-950', type:'风机', watts:'950', label:'950W 风机', price:1020 },
  { id:'blower-1100-standard', type:'风机', watts:'1100', label:'1100W 普通风机', price:1200 },
  { id:'blower-1100-commercial', type:'风机', watts:'1100', label:'1100W 商用风机', price:1440 },
  { id:'blower-1500-standard', type:'风机', watts:'1500', label:'1500W 普通风机', price:1600 },
  { id:'blower-1500-commercial', type:'风机', watts:'1500', label:'1500W 商用风机', price:1680 },
  { id:'pump-600', type:'气泵', watts:'600', label:'600W 气泵', price:350 },
  { id:'pump-800', type:'气泵', watts:'800', label:'800W 气泵', price:450 },
  { id:'pump-1200', type:'气泵', watts:'1200', label:'1200W 气泵', price:600 },
  { id:'pump-1800', type:'气泵', watts:'1800', label:'1800W 气泵', price:900 }
];
const EQUIPMENT_BY_ID = new Map(EQUIPMENT_MODELS.map(model=>[model.id,model]));
EQUIPMENT_BY_ID.set('pump-500', EQUIPMENT_BY_ID.get('pump-600'));
const EQUIPMENT_OPTIONS = EQUIPMENT_MODELS.map(({id,type,label})=>({id,type,label}));

function equipmentModelForSpec(type, spec) {
  if (spec.model) return EQUIPMENT_BY_ID.get(spec.model) || null;
  if (!type) return null;
  const watts = String(spec.watts);
  // Older wattage-only entries used the previous catalog, where 1500W was commercial
  // and the 600W pump was labeled as 500W.
  if (type==='风机' && watts==='1500') return EQUIPMENT_BY_ID.get('blower-1500-commercial');
  if (type==='气泵' && watts==='500') return EQUIPMENT_BY_ID.get('pump-600');
  const matches = EQUIPMENT_MODELS.filter(model=>model.type===type && model.watts===watts);
  return matches.length===1 ? matches[0] : null;
}

function orderEquipmentRows(order, products) {
  return orderProductKeys(order, products).map(({key,fallback},index) => {
    const product = products[index];
    const original = normalizeBlowerChoice(product.blower);
    const description = String(product.blower || '').replace(/\s+/g, '');
    const excluded = original.startsWith('不包') || /^(?:无|不含|不包含|不含有|没有|不带)(?:风机|气泵)$/.test(description) ||
      description === '不包含';
    const saved = order.order_equipment?.[key] || order.order_equipment?.[fallback];
    const type = excluded ? '' : (original.startsWith('包') ? original.slice(1) : saved?.type || '');
    let specs = [];
    if (!excluded && saved) {
      if (Array.isArray(saved.specs)) {
        specs = saved.type===type ? saved.specs : saved.specs.filter(spec=>EQUIPMENT_BY_ID.has(spec.model));
      } else if (saved.type===type && saved.watts) {
        const quantity = Number(product.quantity);
        specs = [{ quantity:Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null, watts:saved.watts }];
      }
    }
    specs = specs.map(spec=>{
      const model = equipmentModelForSpec(type,spec);
      return model ? {...spec,model:model.id,watts:model.watts} : spec;
    });
    const requiredType = order.equipment_by_choice && !excluded ? type : '';
    if (requiredType) specs=specs.filter(spec=>EQUIPMENT_BY_ID.get(spec.model)?.type===requiredType);
    return { key, ...(requiredType ? {requiredType} : {}), product_name: product.product_name || '', excluded, none:!excluded&&!type&&saved?.none===true, type, specs };
  });
}

function equipmentForFinance(rows) {
  return rows.flatMap(({product_name, type, specs}) => {
    if (!specs.length) return type ? [{ product_name,type,quantity:null,watts:null }] : [];
    return specs.map(({quantity,watts,model})=>{
      const choice = EQUIPMENT_BY_ID.get(model);
      return {product_name,type:choice?.type || type,quantity,watts,...(choice ? {model_label:choice.label} : {})};
    });
  });
}

function orderEquipmentVersion(rows) {
  return createHash('sha256').update(json(rows)).digest('hex');
}

function financeBlowerCount(products, equipment) {
  let blower_count = 0;
  let blower_count_incomplete = products.length === 0;
  for (const [index, product] of products.entries()) {
    const { type, excluded, none, specs } = equipment[index];
    if (specs.length && specs.every(spec=>spec.model && Number.isSafeInteger(spec.quantity) && spec.quantity > 0)) {
      blower_count += specs.reduce((total,spec)=>total+(EQUIPMENT_BY_ID.get(spec.model)?.type==='风机' ? spec.quantity : 0),0);
      continue;
    }
    const recorded = specs.length && specs.every(spec=>Number.isSafeInteger(spec.quantity) && spec.quantity > 0);
    const quantity = recorded ? specs.reduce((total,spec)=>total+spec.quantity,0) : Number(product.quantity);
    if ((!type && !excluded && !none) || (type === '风机' && (!Number.isSafeInteger(quantity) || quantity < 1))) {
      blower_count_incomplete = true;
    } else if (type === '风机') {
      blower_count += quantity;
    }
  }
  return { blower_count, blower_count_incomplete };
}

function catalogEquipmentCost({excluded,none,type,specs}) {
  if (excluded || none) return '0';
  if (!specs.length) return null;
  let total = 0;
  for (const spec of specs) {
    const model = equipmentModelForSpec(type,spec);
    if (!model || !Number.isSafeInteger(spec.quantity) || spec.quantity < 1 || spec.quantity > 1000000) return null;
    total += model.price * spec.quantity;
  }
  return String(total);
}

export function shopifyLineSummary(items) {
  const names = [];
  let quantity = 0;
  let counted = false;
  for (const item of Array.isArray(items) ? items : []) {
    const name = String(item?.name || '').trim();
    if (name && !names.includes(name)) names.push(name);
    if (Number.isSafeInteger(item?.quantity) && item.quantity > 0) {
      quantity += item.quantity;
      counted = true;
    }
  }
  return { product_name: names.join(' / '), quantity: counted && Number.isSafeInteger(quantity) ? quantity : null };
}

export function shopifyExtraCostLine(name) {
  const title = String(name || '').normalize('NFKC').trim();
  return /^(?:(?:extra|additional)\s+(?:(?:shipping|freight)\s+)?(?:fee|charge|cost)|(?:design|mock[\s-]*up)\s+(?:fee|charge|cost))\b/i.test(title) ||
    /^(?:(?:remaining\s+)?balance\s+(?:payment|due)|different\s+price\s+for|price\s+difference)\b/i.test(title) ||
    /^(?:(?:cost|fee|charge)\s+for\s+(?:(?:\d+|a|an)\s+)?(?:custom\s+)?logos?|(?:custom\s+)?logo\s+(?:fee|charge|cost))\b/i.test(title) ||
    /^(?:尾款|补差价|补运费|设计费|标志制作费|logo\s*(?:费|费用))/i.test(title);
}

function onlyShopifyExtraCosts(row) {
  return Array.isArray(row.products) && row.products.length
    ? row.products.every(product=>shopifyExtraCostLine(product?.product_name))
    : String(row.product_name || row.shopify_product_name || '').split(' / ').every(shopifyExtraCostLine);
}

export function shopifyShippingChoice(text) {
  const value = String(text || '');
  // Whole words, so "overseas" or "season" is not 海运. Both words together,
  // such as "Sea Express", stay empty instead of inventing another mode.
  const sea = /\bsea\b/i.test(value), express = /\bexpress\b/i.test(value);
  if (sea === express) return '';
  return sea ? 'domestic_sea' : 'domestic_express';
}

const BLOWER_WORD = /\bblower\b|风机/i;
const PUMP_WORD = /\bpump\b|气泵/i;

function equipmentKinds(text) {
  const value = String(text || '');
  const kinds = [];
  if (BLOWER_WORD.test(value)) kinds.push('blower');
  if (PUMP_WORD.test(value)) kinds.push('pump');
  return kinds;
}

function equipmentExcluded(text, kind) {
  const word = kind === 'blower' ? '(?:blower|风机)' : '(?:pump|气泵)';
  const value = String(text || '');
  return new RegExp(`\\b(?:without|no|not)\\b[\\s\\S]{0,40}${word}`, 'i').test(value)
    || new RegExp(`${word}\\s*(?:[:：-]\\s*)?(?:not included|excluded|不包含|不含|不包|无)(?:$|[\\s/,，])`, 'i').test(value)
    || new RegExp(`(?:不包含|不含有|不含|不带|不包|没有|无)\\s*${kind === 'blower' ? '风机' : '气泵'}`).test(value);
}

export const BLOWER_OPTIONS = ['包风机', '包气泵', '不包风机', '不包气泵'];
const BLOWER_ALIASES = { '风机': '包风机', '气泵': '包气泵' };

// A custom salesperson order number is invalid when, after trim and after
// removing one leading "#", only digits remain. 9052 and #9052 are both
// rejected. Shopify's 后台订单号 does not use this rule.
export const CUSTOM_ORDER_NUMBER_RULE = '不能是纯数字，也不能是纯 # 加数字';

export function isPurelyNumericOrderNumber(value) {
  return /^\d+$/.test(String(value ?? '').trim().replace(/^#/, ''));
}

export function normalizeBlowerChoice(value) {
  const text = String(value || '').trim();
  if (BLOWER_OPTIONS.includes(text)) return text;
  return Object.hasOwn(BLOWER_ALIASES,text) ? BLOWER_ALIASES[text] : '';
}

export function shopifyBlowerChoice(text) {
  const kinds = equipmentKinds(text);
  // One order field cannot represent both a blower and a pump.
  if (kinds.length !== 1) return '';
  const excluded = equipmentExcluded(text, kinds[0]);
  if (kinds[0] === 'blower') return excluded ? '不包风机' : '包风机';
  return excluded ? '不包气泵' : '包气泵';
}

function optionLabel(option) {
  return [option?.name, option?.value].map(part => String(part || '').trim()).filter(Boolean).join(' ');
}

// Checkout shipping is often only "Free Shipping". Sea/express and blower/pump
// are read from the line-item name and variantTitle, which order access can
// already see. selectedOptions are used only when a caller already has them.
export function shopifyVariantChoices(order, items = []) {
  const shippingParts = [];
  const equipmentParts = [];
  const lines = order?.shippingLines?.nodes || order?.shipping_lines || [];
  for (const line of lines) shippingParts.push([line?.title, line?.code].filter(Boolean).join(' '));
  for (const item of items || []) {
    const options = [...(item?.variant?.selectedOptions || item?.selectedOptions || []),
      ...(item?.customAttributes || []).filter(field=>equipmentKinds(field.key).length).map(field=>({name:field.key,value:field.value}))];
    for (const option of options) {
      const text = optionLabel(option);
      if (/ship|运输|freight|delivery/i.test(String(option?.name || ''))) shippingParts.push(text);
      if (equipmentKinds(text).length) {
        const value=String(option?.value || '').trim();
        if (!value) continue;
        if (equipmentKinds(value).length) equipmentParts.push(value);
        else if (/^(?:no|without|not included|否|不包|不含|不包含|无)$/i.test(value)) equipmentParts.push('without '+text);
        else if (/^(?:yes|with|included|是|包|含|包含|有|\d+\s*w)$/i.test(value)) equipmentParts.push(text);
      }
    }
    const titles = [item?.variantTitle, item?.variant?.title, item?.name].map(part => String(part || '').trim()).filter(Boolean);
    const title = titles.join(' ');
    if (/\bsea\b|\bexpress\b/i.test(title)) shippingParts.push(title);
    for (const part of titles) if (equipmentKinds(part).length) equipmentParts.push(part);
  }
  const blowers = [...new Set(equipmentParts.map(part => shopifyBlowerChoice(part)))];
  return {
    shipping_mode: shopifyShippingChoice(shippingParts.join('\n')),
    blower: blowers.length === 1 ? blowers[0] : ''
  };
}

export function shopifyGraphqlErrorDetail(errors) {
  const list = Array.isArray(errors) ? errors : [];
  return list.slice(0, 5).map(error => {
    const code = typeof error?.extensions?.code === 'string' ? error.extensions.code : '';
    const path = Array.isArray(error?.path) ? error.path.map(part => String(part)).join('.') : '';
    const message = String(error?.message || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    return [code, path, message].filter(Boolean).join(' ');
  }).filter(Boolean).join('; ');
}

export function shopifyCustomerInfo(parts = {}) {
  return ['name', 'address', 'email', 'phone'].map(key => String(parts[key] || '').trim()).filter(Boolean).join('\n');
}

// China Standard Time, UTC+8. Asia/Shanghai does not observe daylight saving.
export function beijingOrderDate(value = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
}

// Weekly reports stay in this file. The live deployer copies tencent-data-core.mjs
// and would crash if this module imported a new helper that it does not install.
const WEEKLY_REPORTS = 'weekly_reports';
// Kept out of TABLES on purpose. visibleRows() would otherwise hand every
// account every other account's notifications. Read and write go through
// userNotifications() and createNotifications().
const USER_NOTIFICATIONS = 'user_notifications';
const WEEKLY_DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKLY_NUMBER = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
export const EMPTY_WEEKLY_REPORT_MESSAGE = '请先填写周报内容，再保存';

function weeklyCalendarUtc(iso) {
  if (!WEEKLY_DATE.test(iso)) return null;
  const [year, month, day] = iso.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return null;
  return utc;
}

export function addCalendarDays(iso, days) {
  const utc = weeklyCalendarUtc(iso);
  if (!utc || !Number.isInteger(days)) return '';
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

// Beijing weeks run Thursday through Wednesday. week_start is the Thursday.
export function beijingWeekRange(value = new Date()) {
  const today = typeof value === 'string' ? value : beijingOrderDate(value);
  const utc = weeklyCalendarUtc(today);
  if (!utc) throw Object.assign(Error('日期无效'), { status: 400 });
  const weekStart = addCalendarDays(today, -((utc.getUTCDay() + 7 - 4) % 7));
  return { week_start: weekStart, week_end: addCalendarDays(weekStart, 6) };
}

function weeklyThursday(iso) {
  const utc = weeklyCalendarUtc(iso);
  if (!utc || utc.getUTCDay() !== 4) throw Object.assign(Error('周报周期必须是北京时间周四至周三，week_start 请填周四'), { status: 400 });
  return { week_start: iso, week_end: addCalendarDays(iso, 6) };
}

function parseWeeklyStoredNumber(value, integer, label) {
  if (value == null || String(value).trim() === '') return null;
  const text = String(value).trim();
  if (!WEEKLY_NUMBER.test(text) || text.length > 16) throw Object.assign(Error(`请填写有效的${label}`), { status: 400 });
  if (integer && text.includes('.')) throw Object.assign(Error(`${label}请填写整数`), { status: 400 });
  return text.includes('.') ? text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : text;
}

const ORDER_MONEY_FIELDS = ['order_total_usd', 'freight_cost', 'shopify_order_total', 'shopify_order_currency', 'shopify_order_partially_refunded'];
const ORDER_LIST_AMOUNT_START = '2026-12-01';
const FACTORY_ORDER_NUMBER_START = '2026-12-01';
const SHIPPING_FINANCIAL_START = '2026-12-07';
export const SHIPPING_START_STEPS = new Set(['production','production_shipping','ready_to_ship','shipping_selection']);
const SHIPPING_STARTED_STEPS = new Set(['tracking','air_pickup','domestic_customs','batch_shipping']);

export function shippingRequiresFinancials(value) {
  const date = new Date(value);
  return Number.isFinite(+date) && beijingOrderDate(date)>=SHIPPING_FINANCIAL_START;
}

function equipmentDetails(order) {
  const items = Array.isArray(order.products) ? order.products.filter(Boolean) : [];
  const rows = orderEquipmentRows(order,items.length?items:[order]);
  return {rows,version:orderEquipmentVersion(rows),models:EQUIPMENT_OPTIONS};
}

function readEquipmentUpdate(order,input,required) {
  const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
  const {rows,version}=equipmentDetails(order);
  const editable=rows.filter(row=>!row.excluded);
  if(!editable.length)return {};
  if(!input || input.version!==version) fail('请核对当前订单的气泵／风机资料',input?409:400);
  if(!Array.isArray(input.items)||input.items.length!==editable.length) fail('请核对产品配件');
  const order_equipment={};
  for(const [index,row] of editable.entries()){
    const item=input.items[index];
    if(item?.key!==row.key||!Array.isArray(item.specs)||item.specs.length>100) fail('请核对产品配件');
    if(item.none===true){
      if(row.type||item.specs.length) fail('请核对产品是否需要气泵／风机');
      order_equipment[row.key]={none:true};
      continue;
    }
    const specs=[];
    for(const spec of item.specs){
      if(!spec||typeof spec!=='object') fail('请核对产品配件');
      const quantity=parseWeeklyStoredNumber(spec.quantity,true,'配件数量');
      if(!required&&quantity===null&&!spec.model)continue;
      if(quantity===null||Number(quantity)<=0||Number(quantity)>1000000) fail('配件数量须填有效的正整数');
      const model=EQUIPMENT_BY_ID.get(spec.model);
      if(!model || (row.requiredType && model.type!==row.requiredType)) fail('请为每组气泵／风机选择正确的型号');
      specs.push({quantity:Number(quantity),watts:model.watts,model:model.id});
    }
    if(required&&!specs.length) fail((row.product_name||'该产品')+'：请选择气泵／风机型号并填写数量');
    if(specs.length||row.type)order_equipment[row.key]={type:row.type,specs};
  }
  return order_equipment;
}

function isCostExemptOrder(order) {
  if (/赔\s*偿\s*单/.test(order?.order_no)) return true;
  // A separate blower shipment references an existing order. Never match the blower option alone.
  const compact=value=>String(value??'').normalize('NFKC').replace(/\s+/g,'');
  const reference=/^#*(?:给|为)#?\d+.*?(?:补配|另配|加配|配|补发|补寄)(?:[零一二两三四五六七八九十百\d]+[个台只套]?)?(?:\d+(?:W|瓦))?风机$/i;
  const blower=/^(?:\d+(?:W|瓦))?(?:普通|高压)?风机(?:[x×*]\d+)?$/i;
  const number=compact(order?.order_no).split('/');
  const products=order?.products?.length ? order.products : [order];
  const names=products.flatMap(product=>compact(product?.product_name).split('/'));
  const parts=[...number,...names];
  if (!parts.some(part=>reference.test(part))) return false;
  return [...number.slice(1),...names].every(part=>!part||reference.test(part)||blower.test(part));
}

function readyForCostReporting(order) {
  const freight=order.freight_cost;
  return !isCostExemptOrder(order) && (typeof freight==='string'||typeof freight==='number') &&
    present(freight) && Number.isFinite(Number(freight)) && Number(freight)>=0;
}

export function shippingFinancialFields(order,input,shippingDates) {
  if(isCostExemptOrder(order)||!shippingDates.some(shippingRequiresFinancials))return {};
  return {
    freight_cost:requiredOrderAmount(input?.freight_cost,'运费（人民币）'),
    order_equipment:readEquipmentUpdate(order,input?.equipment,true)
  };
}
const FACTORY_ORDER_NUMBER_SPACE = 36 ** 4;

function shouldIssueFactoryOrderNumber(order) {
  if (order.deleted_at || order.current_step===SALESPERSON_DRAFT || !orderNumberKey(order.order_no)) return false;
  const created = new Date(order.created_at);
  const date = typeof order.order_date==='string' && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(order.order_date)
    ? order.order_date.slice(0,10) : (Number.isFinite(+created) ? beijingOrderDate(created) : '');
  return date>=FACTORY_ORDER_NUMBER_START;
}

function orderIsInAmountList(order) {
  const created = new Date(order.created_at);
  const date = order.order_date?.slice(0, 10) || (Number.isFinite(+created) ? beijingOrderDate(created) : '');
  return !order.deleted_at && date >= ORDER_LIST_AMOUNT_START;
}

const FINANCE_ORDER_START = '2026-11-15';

function financeOrderDate(order) {
  const date = typeof order.order_date==='string' && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(order.order_date)
    ? order.order_date.slice(0,10) : '';
  if (date && weeklyCalendarUtc(date)) return date;
  const created = new Date(order.created_at || '');
  return Number.isFinite(+created) ? beijingOrderDate(created) : '';
}

function requiredOrderAmount(value, label) {
  const amount = parseWeeklyStoredNumber(value, false, label);
  if (amount === null) throw Object.assign(Error(`请填写${label}`), { status: 400 });
  return amount;
}

function sumFinanceCosts(lines) {
  const values = lines.flatMap(({costs}) => [costs.product_cost, costs.blower_cost]);
  if (!values.length || values.some(value => !WEEKLY_NUMBER.test(String(value ?? '')))) return null;
  const parts = values.map(value => String(value).split('.'));
  const scale = Math.max(...parts.map(([,fraction]) => fraction?.length || 0));
  const minorUnits = parts.reduce((total,[whole,fraction='']) => total + BigInt(whole+fraction.padEnd(scale,'0')),0n);
  const digits = String(minorUnits).padStart(scale+1,'0');
  if (!scale) return digits;
  const fraction = digits.slice(-scale).replace(/0+$/,'');
  return digits.slice(0,-scale)+(fraction?'.'+fraction:'');
}

export function shopifyOrderMoney(order) {
  const partialRefund = order?.displayFinancialStatus === 'PARTIALLY_REFUNDED';
  const prices = partialRefund ? order.netPaymentSet : order?.currentTotalPriceSet;
  const amounts = [prices?.shopMoney, prices?.presentmentMoney].filter(money =>
    /^[A-Z]{3}$/.test(money?.currencyCode || '') &&
    typeof money?.amount === 'string' && money.amount.length <= 16 && WEEKLY_NUMBER.test(money.amount));
  const usd = amounts.find(money => money.currencyCode === 'USD');
  const yuan = partialRefund && amounts.find(money => money.currencyCode === 'CNY');
  const original = usd || yuan || amounts[1] || amounts[0];
  if (!original) return {};
  const usdAmount = usd?.amount ?? (yuan ? (Number(yuan.amount) / 6.7).toFixed(2) : null);
  return {
    shopify_order_total: parseWeeklyStoredNumber(original.amount, false, 'Shopify 订单总金额'),
    shopify_order_currency: original.currencyCode,
    shopify_order_partially_refunded: partialRefund,
    ...(usdAmount && usdAmount.length <= 16 ? { order_total_usd: parseWeeklyStoredNumber(usdAmount, false, '订单总金额') } : {})
  };
}

function storedShopifyOrderId(order) {
  const known = String(order.shopify_order_id || '');
  return /^\d+$/.test(known) ? 'gid://shopify/Order/'+known : (known || order.id);
}

function legacyShopifyOrderMatches(order, source) {
  const id = source?.id;
  const number = orderNumberKey(source?.name);
  const email = String(source?.email || '').trim().toLowerCase();
  return !order.deleted_at && /^gid:\/\/shopify\/Order\/\d+$/.test(id || '') &&
    /^\d+$/.test(number) && orderNumberKey(order.order_no) === number &&
    !order.shopify_order_id && !/^gid:\/\/shopify\/Order\/\d+$/.test(order.id || '') &&
    Boolean(email && extractCustomerContacts(order.customer_info).emails.includes(email));
}

const now = () => new Date().toISOString();
const tokenHash = value => createHash('sha256').update(value).digest('hex');
const json = value => JSON.stringify(value ?? null);

function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function passwordMatches(password, encoded = '') {
  // Imported Supabase profiles deliberately start without a local password
  // hash. Treat that as a non-match so the auth route can verify the legacy
  // password once and persist a Tencent-local hash.
  const [salt, expectedHex] = String(encoded || '').split(':');
  if (!salt || !expectedHex) return false;
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function decodeFilter(raw) {
  const value = String(raw ?? '');
  if (value === 'is.null') return { op: 'is', value: null };
  const dot = value.indexOf('.');
  return dot < 0 ? { op: 'eq', value } : { op: value.slice(0, dot), value: value.slice(dot + 1) };
}

function scalar(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null') return null;
  return value;
}

function matches(row, key, raw) {
  const { op, value } = decodeFilter(raw);
  const current = row[key];
  if (op === 'is') return current == null;
  if (op === 'eq') return String(current ?? '') === String(scalar(value) ?? '');
  if (op === 'neq') return String(current ?? '') !== String(scalar(value) ?? '');
  if (op === 'like' || op === 'ilike') {
    const escaped = value.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
    return new RegExp(`^${escaped}$`, op === 'ilike' ? 'i' : '').test(String(current ?? ''));
  }
  if (op === 'in') {
    const list = value.replace(/^\(|\)$/g, '').split(',').map(item => decodeURIComponent(item).replace(/^"|"$/g, ''));
    return list.includes(String(current ?? ''));
  }
  if (op === 'gt') return current > scalar(value);
  if (op === 'gte') return current >= scalar(value);
  if (op === 'lt') return current < scalar(value);
  if (op === 'lte') return current <= scalar(value);
  return true;
}

function project(row, select) {
  if (!select || select === '*') return row;
  const fields = select.split(',').map(value => value.trim()).filter(value => /^[a-zA-Z0-9_]+$/.test(value));
  return Object.fromEntries(fields.map(field => [field, row[field]]));
}

export class TencentDataStore {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.function('order_number_key',{deterministic:true},orderNumberKey);
    this.tableCache = new Map();
    this.db.exec(`
      pragma journal_mode=WAL;
      pragma synchronous=NORMAL;
      pragma foreign_keys=ON;
      pragma busy_timeout=5000;
      create table if not exists records (
        table_name text not null,
        record_id text not null,
        data text not null,
        primary key (table_name, record_id)
      );
      create index if not exists records_table_idx on records(table_name);
      create table if not exists accounts (
        id text primary key,
        email text not null unique collate nocase,
        password_hash text,
        created_at text not null
      );
      create table if not exists sessions (
        token_hash text primary key,
        user_id text not null,
        kind text not null,
        expires_at integer not null
      );
      create index if not exists sessions_user_idx on sessions(user_id);
      create table if not exists meta (key text primary key, value text not null);
      create table if not exists salesperson_order_drafts (
        user_id text not null,
        order_id text not null,
        data text not null,
        updated_at text not null,
        primary key (user_id, order_id)
      );
      create index if not exists salesperson_drafts_order on salesperson_order_drafts(order_id);
      create table if not exists customer_directory (
        id text primary key, owner text not null, name text not null, name_key text not null,
        source text not null, created_at text not null, product text not null, notes text not null,
        legacy text not null default '{}'
      );
      create index if not exists customers_owner_date on customer_directory(owner, created_at, id);
      create index if not exists customers_local_day on customer_directory(${CUSTOMER_DAY}, ${CUSTOMER_TIME}, id);
      create index if not exists customers_name_key on customer_directory(name_key);
      create table if not exists customer_directory_emails (
        email text not null, customer_id text not null references customer_directory(id),
        primary key(email, customer_id)
      );
      create index if not exists customer_email_owner on customer_directory_emails(customer_id);
      create table if not exists finance_order_costs (
        order_id text primary key,
        product_cost text,
        blower_cost text
      );
      create table if not exists finance_product_costs (
        order_id text not null,
        product_key text not null,
        product_cost text,
        blower_cost text,
        primary key (order_id, product_key)
      );
      create table if not exists factory_order_numbers (
        number text primary key not null check (
          length(number)=4 and number not glob '*[^A-Z0-9]*' and number glob '*[A-Z]*' and number glob '*[0-9]*'
        ),
        order_id text not null unique
      );
    `);
  }

  count(table) {
    return this.db.prepare('select count(*) count from records where table_name=?').get(table).count;
  }

  all(table) {
    const version = this.db.prepare('pragma data_version').get().data_version;
    if (version !== this.dataVersion) { this.tableCache.clear(); this.dataVersion = version; }
    if (!this.tableCache.has(table)) {
      this.tableCache.set(table, this.db.prepare('select data from records where table_name=?').all(table).map(({ data }) => JSON.parse(data)));
    }
    // Callers historically received fresh row objects. Preserve that contract
    // while avoiding repeated SQLite reads and JSON parsing for every request.
    return this.tableCache.get(table).map(row => ({ ...row }));
  }

  put(table, row) {
    const next = { ...correctedFactoryRecord(table,row) };
    if ((table==='orders'||table==='order_shipments') && isMark(next.forwarder_name)) next.forwarder_name='Mark';
    if (table==='partners' && next.kind==='forwarder' && isMark(next.name)) next.name='Mark';
    if (!next.id && table !== 'app_settings' && table !== 'internal_resource_tables') next.id = randomUUID();
    const id = String(next.id ?? next.key ?? next.resource_key);
    if (!id || id === 'undefined') throw Error(`缺少 ${table} 主键`);
    const eligible=table==='orders' && shouldIssueFactoryOrderNumber(next);
    const ownTransaction=eligible && !this.db.isTransaction;
    if (ownTransaction) this.db.exec('BEGIN IMMEDIATE');
    try {
      if (table==='orders') {
        const number=this.factoryOrderNumber(id,eligible);
        if (number) next.factory_order_no=number;
        else delete next.factory_order_no;
      }
      this.writeRecord(table,next,id);
      if (ownTransaction) this.db.exec('COMMIT');
    } catch (error) {
      if (ownTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
    this.tableCache.delete(table);
    return next;
  }

  writeRecord(table,next,id) {
    const orderKey=table==='orders'&&!next.deleted_at?orderNumberKey(next.order_no):'';
    const conflictClause='on conflict(table_name,record_id) do update set data=excluded.data';
    if (orderKey) {
      // Check and write in one SQLite statement so concurrent creates cannot
      // both admit the same number. Existing twins can still be updated in place.
      const activeNumber=`table_name='orders' and coalesce(json_extract(data,'$.deleted_at'),'')=''
        and order_number_key(json_extract(data,'$.order_no'))=?`;
      const result=this.db.prepare(`
        insert into records(table_name,record_id,data)
        select 'orders',?,?
        where exists(select 1 from records where record_id=? and ${activeNumber})
          or not exists(select 1 from records where record_id<>? and ${activeNumber})
        ${conflictClause}
      `).run(id,json(next),id,orderKey,id,orderKey);
      if (!result.changes) throw Object.assign(Error('订单号已存在'),{status:409});
    } else {
      this.db.prepare('insert into records(table_name,record_id,data) values(?,?,?) '+conflictClause).run(table,id,json(next));
    }
  }

  factoryOrderNumber(id,eligible) {
    const existing=this.db.prepare('SELECT number FROM factory_order_numbers WHERE order_id=?').get(id);
    if (existing || !eligible) return existing?.number;
    const reserve=this.db.prepare('INSERT INTO factory_order_numbers(number,order_id) VALUES (?,?) ON CONFLICT(number) DO NOTHING');
    const start=randomInt(FACTORY_ORDER_NUMBER_SPACE);
    for (let offset=0;offset<FACTORY_ORDER_NUMBER_SPACE;offset++) {
      const number=((start+offset)%FACTORY_ORDER_NUMBER_SPACE).toString(36).toUpperCase().padStart(4,'0');
      if (/[A-Z]/.test(number) && /[0-9]/.test(number) && reserve.run(number,id).changes) return number;
    }
    throw Object.assign(Error('4 位工厂单号已用尽'),{status:409});
  }

  backfillFactoryOrderNumbers() {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const orders=this.all('orders').filter(order=>shouldIssueFactoryOrderNumber(order) && !order.factory_order_no);
      for (const order of orders) this.put('orders',order);
      this.db.exec('COMMIT');
      return orders.length;
    } catch (error) {
      this.db.exec('ROLLBACK');
      this.tableCache.delete('orders');
      throw error;
    }
  }

  archiveDuplicateOrderCopies(number, verifiedIds) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows=this.all('orders').filter(row=>!row.deleted_at&&orderNumberKey(row.order_no)===orderNumberKey(number));
      if (rows.length<=1) {
        this.db.exec('COMMIT');
        return {archived:0};
      }
      if (rows.length!==verifiedIds.length||rows.some(row=>!verifiedIds.includes(row.id))) throw Error('待归并订单与核对清单不一致');
      const required=['customer_info','order_date','product_name'];
      const keys=[...required,'business_name','quantity','current_step','size','tracking_no','blower_tracking_no','shopify_order_id'];
      for (const key of keys) {
        const values=new Set(rows.map(row=>String(row[key]??'').trim().replace(/\s+/g,' ').toLowerCase()).filter(Boolean));
        if (values.size>1 || (required.includes(key)&&rows.some(row=>!present(row[key])))) {
          throw Error('重复订单的 '+key+' 需要人工核对');
        }
      }
      const relationTables=['order_shipments','order_issues','order_images','order_events','order_factories'];
      const relations=relationTables.map(table=>this.all(table));
      const scores=new Map(rows.map(row=>[row.id,relations.map(items=>items.filter(item=>item.order_id===row.id).length)]));
      rows.sort((a,b)=>{
        const aScore=scores.get(a.id),bScore=scores.get(b.id);
        return bScore.reduce((first,value,index)=>first||value-aScore[index],0) ||
          String(b.updated_at||'').localeCompare(String(a.updated_at||'')) ||
          String(a.created_at||'').localeCompare(String(b.created_at||'')) || a.id.localeCompare(b.id);
      });
      const [primary,...duplicates]=rows;
      const hasProductCosts=this.db.prepare('SELECT 1 FROM finance_product_costs WHERE order_id=? LIMIT 1');
      if (duplicates.some(row=>hasProductCosts.get(row.id))) throw Error('重复订单的产品成本需要人工核对');
      const readCosts=this.db.prepare('SELECT product_cost,blower_cost FROM finance_order_costs WHERE order_id=?');
      const costs=rows.map(row=>readCosts.get(row.id)).filter(Boolean);
      const amounts=['product_cost','blower_cost'].map(field=>{
        const values=[...new Set(costs.map(cost=>cost[field]).filter(value=>value!=null))];
        if (values.length>1) throw Error('重复订单的成本需要人工核对');
        return values[0]??null;
      });
      const updated={...primary};
      for (const key of ['shopify_order_id','tracking_no','blower_tracking_no','size','requirements','abnormal_note']) {
        if (!present(updated[key])) updated[key]=duplicates.find(row=>present(row[key]))?.[key]??updated[key];
      }
      this.put('orders',updated);
      if (amounts.some(value=>value!=null)) this.db.prepare(`
        INSERT INTO finance_order_costs(order_id,product_cost,blower_cost) VALUES(?,?,?)
        ON CONFLICT(order_id) DO UPDATE SET product_cost=excluded.product_cost,blower_cost=excluded.blower_cost
      `).run(primary.id,...amounts);
      const timestamp=now();
      for (const row of duplicates) this.put('orders',{...row,deleted_at:timestamp,updated_at:timestamp,duplicate_of:primary.id});
      this.db.exec('COMMIT');
      return {archived:duplicates.length, retained:primary.id};
    } catch (error) {
      this.db.exec('ROLLBACK');
      this.tableCache.delete('orders');
      throw error;
    }
  }

  mergeMarkForwarders() {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const partners=this.all('partners').filter(p=>p.kind==='forwarder' && isMark(p.name));
      const keep=partners.find(p=>p.name==='Mark') || partners[0];
      if (keep) {
        const active=partners.some(p=>p.active!==false);
        if (keep.name!=='Mark'||keep.active!==active) this.put('partners',{...keep,name:'Mark',active});
        const remove=this.db.prepare("DELETE FROM records WHERE table_name='partners' AND record_id=?");
        for (const p of partners) if (p.id!==keep.id) remove.run(p.id);
      }
      this.db.exec(`UPDATE records SET data=json_set(data,'$.forwarder_name','Mark')
        WHERE table_name IN ('orders','order_shipments')
        AND lower(trim(json_extract(data,'$.forwarder_name')))='mark'
        AND json_extract(data,'$.forwarder_name')<>'Mark'`);
      this.db.exec('COMMIT');
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      for(const table of ['partners','orders','order_shipments']) this.tableCache.delete(table);
    }
  }

  correctStoredFactoryName() {
    this.db.exec('BEGIN IMMEDIATE');
    const touched = new Set();
    let count = 0;
    try {
      const update=this.db.prepare('UPDATE records SET data=? WHERE table_name=? AND record_id=?');
      const tables=[...FACTORY_TABLES];
      const query=this.db.prepare('SELECT table_name, record_id, data FROM records WHERE table_name IN ('+tables.map(()=>'?').join(',')+') AND instr(data,?)>0');
      for (const {table_name,record_id,data} of query.all(...tables,OLD_FACTORY_NAME)) {
        const row=JSON.parse(data), next=correctedFactoryRecord(table_name,row);
        if (next===row) continue;
        update.run(json(next),table_name,record_id);
        touched.add(table_name);
        count++;
      }
      this.db.exec('COMMIT');
      return count;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      for (const table of touched) this.tableCache.delete(table);
    }
  }

  remove(table, ids) {
    const del = this.db.prepare('delete from records where table_name=? and record_id=?');
    this.db.exec('begin immediate');
    try { ids.forEach(id => del.run(table, String(id))); this.db.exec('commit'); }
    catch (error) { this.db.exec('rollback'); throw error; }
    this.tableCache.delete(table);
  }

  accountByEmail(email) { return this.db.prepare('select * from accounts where email=? collate nocase').get(email); }
  accountById(id) { return this.db.prepare('select * from accounts where id=?').get(id); }

  upsertAccount({ id = randomUUID(), email, password = null, role = 'business' }) {
    const existing = this.accountByEmail(email);
    const userId = existing?.id || id;
    const encoded = password ? passwordHash(password) : existing?.password_hash || null;
    this.db.prepare('insert into accounts(id,email,password_hash,created_at) values(?,?,?,?) on conflict(email) do update set password_hash=coalesce(excluded.password_hash,accounts.password_hash)')
      .run(userId, email.toLowerCase(), encoded, existing?.created_at || now());
    const profile = this.all('profiles').find(row => row.id === userId) || { id: userId, email: email.toLowerCase(), role, created_at: now() };
    profile.email = email.toLowerCase();
    if (profile.email === SUPERVISOR_EMAIL) profile.role = 'follower';
    this.put('profiles', profile);
    return { ...profile, id: userId };
  }

  issueSession(user) {
    if (!this.isUserActive(user.id)) throw Object.assign(Error('账号已被停用'), { status: 403 });
    const access = randomBytes(32).toString('base64url');
    const refresh = randomBytes(48).toString('base64url');
    const epoch = Math.floor(Date.now() / 1000);
    const insert = this.db.prepare('insert into sessions(token_hash,user_id,kind,expires_at) values(?,?,?,?)');
    insert.run(tokenHash(access), user.id, 'access', epoch + 3600);
    insert.run(tokenHash(refresh), user.id, 'refresh', epoch + 2592000);
    return { access_token: access, refresh_token: refresh, token_type: 'bearer', expires_in: 3600, expires_at: epoch + 3600, user: { id: user.id, email: user.email, role: this.profile(user.id)?.role } };
  }

  isFinance(userId) {
    const profile = userId && this.profile(userId);
    return profile?.role === 'finance' && !profile.disabled_at;
  }

  createFinanceAccount(userId, input) {
    if (!this.isSupervisor(userId) || !this.isUserActive(userId)) throw Object.assign(Error('仅主管可以创建财务账号'), {status:403});
    const email = typeof input?.email==='string' ? input.email.trim().toLowerCase() : '';
    const password = input?.password;
    if (email.length>254 || !CUSTOMER_EMAIL.test(email) || typeof password!=='string' || password.length<6 || password.length>4096) {
      throw Object.assign(Error('请输入有效邮箱和至少 6 位的密码'), {status:400});
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.accountByEmail(email)) throw Object.assign(Error('该邮箱已有账号'), {status:409});
      const account = this.upsertAccount({email,password,role:'finance'});
      this.db.exec('COMMIT');
      return {id:account.id,email:account.email,role:account.role};
    } catch (error) {
      this.db.exec('ROLLBACK');
      this.tableCache.delete('profiles');
      throw error;
    }
  }

  issueAiReadKey(userId) {
    const key = 'cp_read_' + randomBytes(32).toString('base64url');
    const keyId = tokenHash(key);
    const expiresAt = Math.floor(Date.now() / 1000) + 30 * 86400;
    this.db.prepare('insert into sessions(token_hash,user_id,kind,expires_at) values(?,?,?,?)')
      .run(keyId, userId, 'ai_read', expiresAt);
    return { key, key_id: keyId, expires_at: new Date(expiresAt * 1000).toISOString() };
  }

  aiReadKeys(userId) {
    return this.db.prepare("select token_hash as key_id, expires_at from sessions where user_id=? and kind='ai_read' and expires_at>? order by expires_at")
      .all(userId, Math.floor(Date.now() / 1000))
      .map(row => ({ ...row, expires_at: new Date(row.expires_at * 1000).toISOString() }));
  }

  revokeAiReadKey(userId, keyId) {
    this.db.prepare("delete from sessions where user_id=? and kind='ai_read' and token_hash=?").run(userId, keyId);
  }

  aiReadPage(table, after, limit) {
    const rows = this.db.prepare('select record_id, data from records where table_name=? and record_id>? order by record_id limit ?')
      .all(table, after, limit + 1);
    return {
      data: rows.slice(0, limit).map(row => JSON.parse(row.data)),
      next_cursor: rows.length > limit ? rows[limit - 1].record_id : null
    };
  }

  session(token, kind = 'access') {
    if (!token) return null;
    const row = this.db.prepare('select * from sessions where token_hash=? and kind=? and expires_at>?').get(tokenHash(token), kind, Math.floor(Date.now() / 1000));
    return row && this.isUserActive(row.user_id) ? this.accountById(row.user_id) : null;
  }

  meta(key) { return this.db.prepare('select value from meta where key=?').get(String(key))?.value ?? null; }
  setMeta(key, value) {
    this.db.prepare('insert into meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(String(key), String(value));
    return String(value);
  }

  revokeUserSessions(userId) { this.db.prepare('delete from sessions where user_id=?').run(userId); }

  setUserActive(userId, active) {
    const profile = this.profile(userId);
    if (!profile) throw Object.assign(Error('用户不存在'), { status: 404 });
    const next = this.put('profiles', { ...profile, disabled_at: active ? null : now() });
    if (!active) this.revokeUserSessions(userId);
    return next;
  }

  isUserActive(userId) { return !this.profile(userId)?.disabled_at; }

  login(email, password) {
    const account = this.accountByEmail(email);
    if (!account || !this.isUserActive(account.id) || !passwordMatches(password, account.password_hash)) return null;
    return this.issueSession(account);
  }

  refresh(refreshToken) {
    const account = this.session(refreshToken, 'refresh');
    if (!account) return null;
    this.db.prepare('delete from sessions where token_hash=?').run(tokenHash(refreshToken));
    return this.issueSession(account);
  }

  revokeSession(token) { if (token) this.db.prepare('delete from sessions where token_hash=?').run(tokenHash(token)); }

  profile(userId) { return this.all('profiles').find(row => row.id === userId); }
  isFollower(userId) { return this.profile(userId)?.role === 'follower'; }
  internalResourcePermissions(userId) {
    const profile = this.profile(userId);
    return { can_edit: Boolean(profile && !profile.disabled_at && (this.isFollower(userId) || this.isSupervisor(userId))) };
  }
  isSupervisor(userId) { return Boolean(userId) && this.accountById(userId)?.email?.toLowerCase() === SUPERVISOR_EMAIL; }

  canReadAllOrders(userId) {
    const actor = this.profile(userId);
    return Boolean(actor && !actor.disabled_at && (actor.role === 'follower' || this.isSupervisor(userId)));
  }

  ownsOrder(userId, order) {
    const actor = this.profile(userId);
    if (!actor || actor.disabled_at || actor.role !== 'business' || !order) return false;
    const explicit = [...new Set([order.business_id, order.business_user_id].filter(value => value != null && String(value).trim()).map(String))];
    if (explicit.length) return explicit.length === 1 && explicit[0] === userId;
    const assignedName = String(order.business_name || '').trim().toLowerCase();
    if (!assignedName) return order.created_by === userId;
    const matches = this.businessOwnersForName(assignedName);
    return matches.length === 1 && matches[0].id === userId;
  }

  businessOwnersForName(value) {
    const assignedName = String(value || '').trim().toLowerCase();
    if (!assignedName) return [];
    const aliases = { 'sales@inflatable-zone.com': 'Ella', 'sherry@inflatable-zone.com': 'Sherry', 'demi@inflatable-zone.com': 'Demi', 'rayna@inflatable-zone.com': 'Rayna' };
    // Ambiguous legacy names grant nobody access until staff assign an ID.
    return this.all('profiles').filter(candidate => {
      if (candidate.role !== 'business' || candidate.disabled_at) return false;
      const email = String(candidate.email || '').trim().toLowerCase();
      return [aliases[email], candidate.business_name, candidate.display_name, candidate.name].filter(Boolean)
        .some(name => String(name).trim().toLowerCase() === assignedName);
    });
  }

  normalizeOrderOwner(order, input) {
    if (!Object.hasOwn(input, 'business_name') || Object.hasOwn(input, 'business_id') || Object.hasOwn(input, 'business_user_id')) return order;
    const owners = this.businessOwnersForName(input.business_name);
    return { ...order, business_id: owners.length === 1 ? owners[0].id : null, business_user_id: null };
  }

  canEditSalespersonProductImages(userId, order) {
    const actor = this.profile(userId);
    if (!actor || actor.disabled_at || actor.role !== 'business') return false;
    if (!order || order.deleted_at) return false;
    if (order.current_step === SALES_SUPPLEMENT && order.shopify_order_id) return true;
    if (order.current_step === SALESPERSON_DRAFT && order.salesperson_draft === true && order.created_by === userId) return true;
    return this.ownsOrder(userId, order) && this.salespersonCanRevise(order);
  }

  canUploadShopifyProductImage(userId, objectPath) {
    const path = String(objectPath || '');
    const orderId = /^([^/]+)\/product-image-[A-Za-z0-9._-]+$/.exec(path)?.[1];
    const owner = draftImageOwner(path);
    if (!orderId || (owner && owner !== userId)) return false;
    return this.canEditSalespersonProductImages(userId, this.all('orders').find(row => row.id === orderId));
  }

  shopifyProductImagePost(userId, body) {
    const rows = Array.isArray(body) ? body : [body];
    return rows.length > 0 && rows.every(row => {
      const path = String(row?.object_path || '');
      return this.canUploadShopifyProductImage(userId, path) && String(row?.order_id || '') === path.split('/')[0];
    });
  }

  canReadOrder(userId, order) {
    if (!userId || !order || (order.deleted_at && !this.isSupervisor(userId))) return false;
    // An unsubmitted 新建下单 draft is not an order yet.
    if (order.current_step === SALESPERSON_DRAFT) return false;
    if (this.canReadAllOrders(userId) || this.ownsOrder(userId, order)) return true;
    // Manual 新建下单 waits at 待跟单创建订单 where every active account can see it.
    // Shopify orders at the same step keep ordinary salesperson ownership.
    if (order.current_step === FOLLOWER_CREATE && order.salesperson_shared === true && !order.shopify_order_id) {
      const actor = this.profile(userId);
      return Boolean(actor && !actor.disabled_at);
    }
    // Only the pre-salesperson stage is visible to every active account.
    // After 下单, normal salesperson ownership applies again.
    if (order.current_step !== SALES_SUPPLEMENT || !order.shopify_order_id) return false;
    const actor = this.profile(userId);
    return Boolean(actor && !actor.disabled_at);
  }

  preserveShopifyIdentity(next, previous = null) {
    delete next.shopify_shared;
    if (previous?.shopify_order_id) next.shopify_order_id = previous.shopify_order_id;
    else delete next.shopify_order_id;
    if (previous?.shopify_product_name) next.shopify_product_name = previous.shopify_product_name;
    else delete next.shopify_product_name;
    return next;
  }

  assertShopifyHandoffWritable(existing, body) {
    const locked = existing && [SALES_SUPPLEMENT, FOLLOWER_CREATE, SALESPERSON_DRAFT].includes(existing.current_step);
    const requested = body && [SALES_SUPPLEMENT, FOLLOWER_CREATE, SALESPERSON_DRAFT].includes(body.current_step);
    if (locked || requested) throw Object.assign(Error('请通过订单交接完成这一步'), { status: 403 });
  }

  visibleOrderMoney(order, userId) {
    const visible = { ...order };
    delete visible.order_equipment;
    delete visible.equipment_available;
    delete visible.equipment_summary;
    if (!this.ownsOrder(userId, order) &&
        !(this.profile(userId)?.role === 'business' && order.current_step === SALES_SUPPLEMENT)) {
      for (const field of ORDER_MONEY_FIELDS) delete visible[field];
    }
    delete visible.freight_cost;
    delete visible.cost_exempt;
    if (isCostExemptOrder(order)) visible.cost_exempt=true;
    if (this.isFollower(userId) && !this.isSupervisor(userId) && (orderIsInAmountList(order) || shippingRequiresFinancials(order.shipped_at) || order.order_equipment)) {
      if (!visible.cost_exempt && present(order.freight_cost)) visible.freight_cost = order.freight_cost;
      const products = Array.isArray(order.products) ? order.products.filter(Boolean) : [];
      const equipment = orderEquipmentRows(order, products.length ? products : [order]);
      visible.equipment_available = equipment.some(row => !row.excluded);
      visible.equipment_summary = equipmentForFinance(equipment).map(({product_name,...spec}) => spec);
    }
    return visible;
  }

  visibleRows(table, userId) {
    const actor = userId && this.profile(userId);
    if (!actor || actor.disabled_at || actor.role==='finance') return [];
    if (table === 'orders') return this.all(table).filter(order => this.canReadOrder(userId, order))
      .map(order => this.visibleOrderMoney(order, userId));
    if (table === 'profiles') return this.all(table).filter(row => this.isSupervisor(userId) || row.id === userId);
    if (table === 'app_settings') return this.all(table).filter(row => this.isSupervisor(userId) || !String(row.key || '').endsWith('_invite'));
    const related = ['order_events', 'order_images', 'order_factories', 'order_shipments', 'order_shipment_events'];
    if (!related.includes(table)) return this.all(table);
    const orderIds = new Set(this.visibleRows('orders', userId).map(order => order.id));
    if (table === 'order_shipment_events') {
      const shipmentIds = new Set(this.all('order_shipments').filter(row => orderIds.has(row.order_id)).map(row => row.id));
      return this.all(table).filter(row => shipmentIds.has(row.shipment_id));
    }
    if (table === 'order_images') {
      const orders = new Map(this.all('orders').map(order => [order.id, order]));
      return this.all(table).filter(row => orderIds.has(row.order_id) && this.canReadDraftImage(userId, row.object_path, orders.get(row.order_id)));
    }
    return this.all(table).filter(row => orderIds.has(row.order_id));
  }

  canReadDraftImage(userId, path, order) {
    const owner = draftImageOwner(path);
    if (!owner) return true;
    if (!order || order.deleted_at) return false;
    if ([SALESPERSON_DRAFT, SALES_SUPPLEMENT].includes(order.current_step)) return owner === userId;
    return Array.isArray(order.products) && order.products.some(product => product.image_paths?.includes(path));
  }

  canReadObject(userId, objectPath) {
    if (this.isFinance(userId)) {
      const id=String(objectPath||'').split('/')[0];
      const order=this.all('orders').find(row=>row.id===id && this.financeOrderVisible(row));
      return Boolean(order && this.financeProductImages(order).includes(objectPath));
    }
    if (draftImageOwner(objectPath)) {
      const actor = this.profile(userId);
      if (!actor || actor.disabled_at) return false;
      const order = this.all('orders').find(row => row.id === objectPath.split('/')[0]);
      const recorded = this.all('order_images').some(row => row.order_id === order?.id && row.object_path === objectPath);
      return recorded && this.canReadDraftImage(userId, objectPath, order) &&
        (order.current_step === SALESPERSON_DRAFT ? order.created_by === userId : this.canReadOrder(userId, order));
    }
    if (this.canReadAllOrders(userId)) return true;
    const references = this.all('order_images').filter(row => row.object_path === objectPath);
    if (references.length) {
      const orders = new Map(this.all('orders').map(order => [order.id, order]));
      return references.some(row => this.canReadOrder(userId, orders.get(row.order_id)));
    }
    // Resource-table illustrations remain shared reference material. Unknown
    // order files, orphan files and guessed order-id prefixes are denied.
    const actor = this.profile(userId);
    if (!actor || actor.disabled_at) return false;
    const referencesPath = value => {
      if (!value || typeof value !== 'object') return false;
      if (value.object_path === objectPath) return true;
      return Object.values(value).some(referencesPath);
    };
    return this.all('internal_resource_tables').some(referencesPath);
  }

  factoryExportImagePaths(orderId) {
    const order = this.all('orders').find(row => row.id === orderId);
    if (!order || order.deleted_at || !order.current_step || [SALES_SUPPLEMENT, FOLLOWER_CREATE, SALESPERSON_DRAFT].includes(order.current_step)) return [];
    const products = Array.isArray(order.products) ? order.products : [];
    const selected = products.length ? new Set(products.flatMap(product => product.image_paths || [])) : null;
    return this.all('order_images').filter(row => row.order_id === orderId &&
      typeof row.object_path === 'string' && row.object_path.startsWith(orderId + '/product-image-') &&
      !row.object_path.slice(orderId.length + 1).includes('/') && (!selected || selected.has(row.object_path)))
      .map(row => row.object_path);
  }

  financeOrderVisible(order,latestDate=addCalendarDays(beijingOrderDate(),-7)) {
    const date=financeOrderDate(order);
    return Boolean(order.order_no && readyForCostReporting(order) && !order.deleted_at && order.current_step!==SALESPERSON_DRAFT &&
      date>=FINANCE_ORDER_START && date<=latestDate);
  }

  financeProductImages(order) {
    const products=Array.isArray(order.products)?order.products:[];
    const assigned=new Set(products.flatMap(product=>Array.isArray(product?.image_paths)?product.image_paths:[]));
    const prefix=order.id+'/product-image-';
    return this.all('order_images').filter(row=>row.order_id===order.id &&
      typeof row.object_path==='string' && row.object_path.startsWith(prefix) &&
      !row.object_path.slice(prefix.length).includes('/') &&
      (products.length?assigned.has(row.object_path):!draftImageOwner(row.object_path))
    ).map(row=>row.object_path);
  }

  financeCostRows(order, products, equipment = orderEquipmentRows(order,products)) {
    const empty = {product_cost:null, blower_cost:null};
    const legacy = this.db.prepare('SELECT product_cost,blower_cost FROM finance_order_costs WHERE order_id=?').get(order.id) || empty;
    const entries = this.db.prepare('SELECT product_key,product_cost,blower_cost FROM finance_product_costs WHERE order_id=?').all(order.id);
    const byKey = new Map(entries.map(({product_key,...costs})=>[product_key,costs]));
    const byProduct = entries.length>0;
    const keys = orderProductKeys(order,products);
    const storageKeys = new Map();
    const lines = equipment.map((row,index)=>{
      const {key,fallback}=keys[index];
      const storageKey=byKey.has(key) || !byKey.has(fallback) ? key : fallback;
      storageKeys.set(key,storageKey);
      const existing=byKey.get(storageKey) || (!byProduct&&products.length===1 ? legacy : empty);
      const blower_cost=catalogEquipmentCost(row) ?? (row.requiredType ? null : existing.blower_cost);
      return {key,costs:{product_cost:existing.product_cost,blower_cost}};
    });
    return {legacy,byProduct,lines,storageKeys,total_cost:sumFinanceCosts(lines)};
  }

  financeOrders(userId, input = {}) {
    const fail = (message, status=400) => { throw Object.assign(Error(message),{status}); };
    if (!this.isFinance(userId)) fail('仅财务账号可以访问',403);
    const latestDate=addCalendarDays(beijingOrderDate(),-7);
    const orders=this.all('orders').filter(order=>this.financeOrderVisible(order,latestDate));
    const fields=product=>({
      product_name:typeof product.product_name==='string'?product.product_name:'',
      size:typeof product.size==='string'?product.size:Array.isArray(product.size)
        ?product.size.filter(size=>typeof size==='string'&&size.trim()).join('\n'):'',
      quantity:['number','string'].includes(typeof product.quantity)?product.quantity:null,
      requirements:typeof product.requirements==='string'?product.requirements:'',
      blower:typeof product.blower==='string'?product.blower:'',
      ...(typeof product.factory_name === 'string' && product.factory_name.trim() ? { factory_name:product.factory_name.trim() } : {}),
      image_urls:httpsUrls(product.image_urls)||[]
    });
    if (input.action==='list') {
      const query=typeof input.query==='string'?input.query.trim().toLowerCase().slice(0,120):'';
      const supplier=typeof input.supplier==='string'?input.supplier.trim():'';
      const {month='',date_from='',date_to='',cost_status=''}=input;
      if (month!=='' && (typeof month!=='string' || !weeklyCalendarUtc(month+'-01'))) fail('月份无效');
      if (date_from!=='' || date_to!=='') {
        if (month || typeof date_from!=='string' || typeof date_to!=='string' ||
            !weeklyCalendarUtc(date_from) || !weeklyCalendarUtc(date_to) || date_from>date_to) fail('请选择有效的起止日期');
      }
      if (!['','filled','unfilled'].includes(cost_status)) fail('成本筛选状态无效');
      const dates = new Map(orders.map(order=>[order.id,financeOrderDate(order)]));
      const month_options = [...new Set([...dates.values()].map(date=>date.slice(0,7)))].sort().reverse();
      const suppliersByOrder = new Map(orders.map(order => [order.id, new Set()]));
      const supplierOptions = new Set();
      for (const row of this.all('order_factories')) {
        if (typeof row.factory_name === 'string' && row.factory_name.trim()) {
          suppliersByOrder.get(row.order_id)?.add(row.factory_name.trim());
        }
      }
      for (const order of orders) {
        const assigned = suppliersByOrder.get(order.id);
        if (Array.isArray(order.products)) {
          for (const product of order.products) {
            if (typeof product?.factory_name === 'string' && product.factory_name.trim()) assigned.add(product.factory_name.trim());
          }
        }
        if (!assigned.size) {
          for (const name of String(order.factory_name || '').split('、').map(name => name.trim()).filter(Boolean)) assigned.add(name);
        }
        for (const name of assigned) supplierOptions.add(name);
      }
      const filteredCosts = new Map();
      const matches=orders.filter(order=>{
        const date=dates.get(order.id);
        if ((month && date.slice(0,7)!==month) || (date_from && (date<date_from || date>date_to))) return false;
        if (supplier && !suppliersByOrder.get(order.id).has(supplier)) return false;
        if (query && ![order.order_no,order.factory_order_no,order.product_name,...(Array.isArray(order.products)?order.products.map(product=>product?.product_name):[])]
          .some(value=>String(value||'').toLowerCase().includes(query))) return false;
        if (!cost_status) return true;
        const items=Array.isArray(order.products)?order.products.filter(Boolean):[];
        const costs=this.financeCostRows(order,items.length?items:[order]);
        const filled=costs.lines.every(line=>WEEKLY_NUMBER.test(String(line.costs.product_cost??'')));
        if (filled!==(cost_status==='filled')) return false;
        filteredCosts.set(order.id,costs);
        return true;
      });
      matches.sort((a,b)=>dates.get(a.id).localeCompare(dates.get(b.id))||
        String(a.created_at||'').localeCompare(String(b.created_at||''))||a.id.localeCompare(b.id));
      const total=matches.length, size=30;
      const page=Math.max(1,Math.min(Math.ceil(total/size),Number.isSafeInteger(input.page)?input.page:1));
      const pageOrders = matches.slice((page-1)*size,page*size);
      return {total,page,month_options,supplier_options:[...supplierOptions].sort((a,b)=>a.localeCompare(b,'zh-CN')),orders:pageOrders.map(order=>{
        const paths=this.financeProductImages(order);
        const items = Array.isArray(order.products) ? order.products.filter(Boolean) : [];
        const products = items.length ? items : [{ ...order, image_urls:order.shopify_image_urls, image_paths:paths }];
        const physicalProducts = items.length ? items : [order];
        const equipment = orderEquipmentRows(order, physicalProducts);
        const costs = filteredCosts.get(order.id) || this.financeCostRows(order,physicalProducts,equipment);
        const suppliers = [...suppliersByOrder.get(order.id)];
        const hasProductAssignments = items.some(item => typeof item.factory_name==='string' && item.factory_name.trim());
        const sharedSupplier = suppliers.length===1 && (!hasProductAssignments || products.length===1) ? suppliers[0] : null;
        return {
          id:order.id,order_no:order.order_no,
          factory_order_no:order.factory_order_no || null,
          order_date:dates.get(order.id),
          freight_cost:order.freight_cost??null,
          suppliers,
          ...financeBlowerCount(products,equipment),
          equipment:equipmentForFinance(equipment),
          products:products.map((product,index)=>{
            const item=equipment[index];
            const content=fields(product);
            return {
              ...content,
              supplier:items.length ? content.factory_name || sharedSupplier : sharedSupplier,
              ...financeBlowerCount([product],[item]),
              equipment:equipmentForFinance([item]),
              equipment_excluded:item.excluded||item.none,
              image_paths:paths.filter(path=>Array.isArray(product.image_paths)&&product.image_paths.includes(path))
            };
          }),
          costs:costs.lines.length===1?costs.lines[0].costs:costs.legacy,
          product_cost_rows:costs.lines,
          total_cost:costs.total_cost,
          uses_product_costs:costs.byProduct
        };
      })};
    }
    if (input.action==='save') {
      const order=orders.find(row=>row.id===input.id);
      if (!order) fail('订单不存在或已删除',404);
      if (!Object.hasOwn(input,'product_cost')) fail('请提交产品成本');
      const product_cost=parseWeeklyStoredNumber(input.product_cost,false,'产品成本');
      const items=Array.isArray(order.products)?order.products.filter(Boolean):[];
      const products=items.length?items:[order];
      const costs=this.financeCostRows(order,products);
      if (costs.byProduct || costs.lines.length>1) {
        const key=input.product_key ?? (costs.lines.length===1?costs.lines[0].key:null);
        const line=costs.lines.find(line=>line.key===key);
        if (!line) fail('产品明细已更新，请刷新后重试',409);
        if (product_cost===null && !present(line.costs.product_cost)) {
          return {...line.costs,total_cost:costs.total_cost};
        }
        this.db.prepare(`INSERT INTO finance_product_costs(order_id,product_key,product_cost) VALUES (?,?,?)
          ON CONFLICT(order_id,product_key) DO UPDATE SET product_cost=excluded.product_cost`)
          .run(order.id,costs.storageKeys.get(key),product_cost);
        return {product_cost,blower_cost:line.costs.blower_cost,total_cost:this.financeCostRows(order,products).total_cost};
      }
      if (Object.hasOwn(input,'product_key') && input.product_key!==costs.lines[0].key) fail('产品明细已更新，请刷新后重试',409);
      const blower_cost=costs.lines[0].costs.blower_cost;
      this.db.prepare(`INSERT INTO finance_order_costs(order_id,product_cost) VALUES (?,?)
        ON CONFLICT(order_id) DO UPDATE SET product_cost=excluded.product_cost`)
        .run(input.id,product_cost);
      return {product_cost,blower_cost,total_cost:sumFinanceCosts([{costs:{product_cost,blower_cost}}])};
    }
    fail('不支持的财务操作');
  }

  orderFinanceTotalCost(order) {
    if (!readyForCostReporting(order)) return null;
    const items = Array.isArray(order.products) ? order.products.filter(Boolean) : [];
    return this.financeCostRows(order,items.length?items:[order]).total_cost;
  }

  orderProfitRate(order, totalCost) {
    if (!readyForCostReporting(order) || !present(order.order_total_usd)) return null;
    const total_cost=totalCost===undefined?this.orderFinanceTotalCost(order):totalCost;
    if (total_cost===null) return null;
    const [cost,freight,total]=[total_cost,order.freight_cost,order.order_total_usd].map(Number);
    if (![cost,freight,total].every(Number.isFinite) || total<=0) return null;
    const grossSalesCny = total * 6.5;
    const profitCny = grossSalesCny * 0.95 - (cost + freight);
    return profitCny / grossSalesCny;
  }

  profitAnalysisOrders(today=beijingOrderDate()) {
    const expressCutoff=addCalendarDays(today,-7);
    const seaCutoff=addCalendarDays(today,-15);
    const shippingCutoffs=new Map([
      ['domestic_express',expressCutoff],['overseas_warehouse',expressCutoff],
      ['domestic_sea',seaCutoff],['domestic_sea_port',seaCutoff]
    ]);
    const batchCutoffs=new Map();
    for(const batch of this.all('order_shipments')){
      const cutoff=shippingCutoffs.get(batch.shipping_mode);
      if (cutoff && (!batchCutoffs.has(batch.order_id) || cutoff<batchCutoffs.get(batch.order_id))) {
        batchCutoffs.set(batch.order_id,cutoff);
      }
    }
    const orders=this.all('orders').filter(order=>order.order_no && readyForCostReporting(order) && !order.deleted_at &&
      ![SALESPERSON_DRAFT,SALES_SUPPLEMENT].includes(order.current_step))
      .map(order=>({order,date:financeOrderDate(order)})).filter(({order,date})=>{
        const cutoff=batchCutoffs.get(order.id) || shippingCutoffs.get(order.shipping_mode);
        return cutoff && date>='2026-11-05' && date<=cutoff;
      });
    orders.sort((a,b)=>b.date.localeCompare(a.date) || String(b.order.created_at||'').localeCompare(String(a.order.created_at||'')) ||
      a.order.id.localeCompare(b.order.id));
    return orders.map(({order,date})=>{
      const total_cost=this.orderFinanceTotalCost(order);
      return {
        id:order.id,order_no:order.order_no,product_name:order.product_name||'',order_date:date,
        quantity:order.quantity??null,
        total_cost,freight_cost:present(order.freight_cost)?order.freight_cost:null,
        profit_rate:this.orderProfitRate(order,total_cost)
      };
    });
  }

  orderFinancials(userId, input = {}) {
    const fail = (message, status) => { throw Object.assign(Error(message), { status }); };
    const actor = this.profile(userId);
    if (!actor || actor.disabled_at || actor.role === 'finance') fail('没有权限', 403);
    if (input.action==='profit_analysis') {
      if (!this.isSupervisor(userId)) fail('没有权限',403);
      return {orders:this.profitAnalysisOrders()};
    }
    if (input.action==='profits') {
      if (!this.isSupervisor(userId)) fail('没有权限',403);
      if (!Array.isArray(input.ids) || input.ids.length>100 ||
          input.ids.some(id=>typeof id!=='string' || !id || id.length>120)) fail('订单列表无效',400);
      const ids=new Set(input.ids);
      const rates=this.all('orders').filter(order=>ids.has(order.id) && readyForCostReporting(order) && !order.deleted_at && this.canReadOrder(userId,order))
        .map(order=>[order.id,this.orderProfitRate(order)]);
      return {rates:Object.fromEntries(rates)};
    }
    const order = this.all('orders').find(row => row.id === input.id && !row.deleted_at);
    if (!order || !this.canReadOrder(userId, order)) fail('订单不存在', 404);
    if (input.action === 'profit' && this.isSupervisor(userId)) {
      return {profit_rate:this.orderProfitRate(order)};
    }
    if (isCostExemptOrder(order) && ['shipping_form','freight','save_freight','fill_freight'].includes(input.action)) fail('此订单无需录入运费',400);
    if (this.isFollower(userId) && input.action==='shipping_form') return {...equipmentDetails(order),freight_cost:order.freight_cost??null};
    if (this.isFollower(userId) && !this.isSupervisor(userId)) {
      if (input.action === 'equipment' || input.action === 'save_equipment') {
        if (!orderIsInAmountList(order) && !shippingRequiresFinancials(order.shipped_at) && !order.order_equipment) fail('这笔订单不在补录范围内', 400);
        if (input.action === 'equipment') return equipmentDetails(order);
        const order_equipment=readEquipmentUpdate(order,input,shippingRequiresFinancials(order.shipped_at));
        const saved=this.put('orders',{...order,order_equipment});
        const {rows,version}=equipmentDetails(saved);
        return {summary:equipmentForFinance(rows),version};
      }
      if (input.action === 'freight') return { freight_cost: order.freight_cost ?? null };
      if (input.action === 'save_freight' || input.action === 'fill_freight') {
        if (input.action === 'fill_freight') {
          if (!orderIsInAmountList(order)) fail('这笔订单不在列表补录范围内', 400);
          if (present(order.freight_cost)) return { freight_cost: order.freight_cost, already_saved: true };
        }
        const freight_cost = requiredOrderAmount(input.freight_cost, '运费');
        this.put('orders', { ...order, freight_cost });
        return { freight_cost };
      }
    }
    if (input.action === 'save_total' && this.salespersonCanRevise(order) && this.ownsOrder(userId, order)) {
      const order_total_usd = requiredOrderAmount(input.order_total_usd, '订单总金额（美元）');
      this.put('orders', { ...order, order_total_usd });
      return { order_total_usd };
    }
    if (input.action === 'fill_total' && actor.role === 'business') {
      const unclaimed = order.current_step === SALES_SUPPLEMENT && Boolean(order.shopify_order_id);
      if (!unclaimed && !(this.salespersonCanRevise(order) && this.ownsOrder(userId, order))) fail('没有权限', 403);
      if (!orderIsInAmountList(order)) fail('这笔订单不在列表补录范围内', 400);
      if (present(order.order_total_usd)) return { order_total_usd: order.order_total_usd, already_saved: true };
      const order_total_usd = requiredOrderAmount(input.order_total_usd, '订单总金额（美元）');
      this.put('orders', { ...order, order_total_usd });
      return { order_total_usd };
    }
    fail('没有权限', 403);
  }

  issueCanCreate(userId, order) {
    return Boolean(order && !order.deleted_at && this.ownsOrder(userId, order));
  }

  issueDisplayName(userId, historicalEmail = '', role = 'business') {
    const profile = this.profile(userId);
    const email = String(profile?.email || historicalEmail).trim().toLowerCase();
    const names = {
      'sales@inflatable-zone.com': 'Ella', 'sherry@inflatable-zone.com': 'Sherry',
      'demi@inflatable-zone.com': 'Demi', 'rayna@inflatable-zone.com': 'Rayna',
      '2548462886@qq.com': 'ICEY', '1544264271@qq.com': '秦枝',
      [SUPERVISOR_EMAIL]: '主管'
    };
    if (names[email]) return names[email];
    const name = [profile?.display_name, profile?.name, profile?.business_name]
      .find(value => typeof value === 'string' && value.trim() && !value.includes('@'));
    return name?.trim() || ((profile?.role || role) === 'follower' ? '跟单' : '业务员');
  }

  hasShopifyOrder(number) {
    const key = orderNumberKey(number);
    return !key || ['orders','shopify_order_intake'].some(table =>
      this.all(table).some(row => orderNumberKey(row.order_no) === key));
  }

  hasShopifyOrderId(id) {
    const sourceId = String(id || '');
    if (!sourceId) return false;
    return this.all('shopify_order_intake').some(row => row.id === sourceId) ||
      this.all('orders').some(row => row.shopify_order_id === sourceId || row.id === sourceId);
  }

  findShopifyOrder(number, id) {
    const key = orderNumberKey(number);
    const sourceId = String(id || '');
    return this.all('orders').find(order => (key && orderNumberKey(order.order_no) === key) || (sourceId && (order.shopify_order_id === sourceId || order.id === sourceId))) || null;
  }

  shopifyOrderNeedsRefresh(number, id, includeProducts = false) {
    if (id && this.meta('dismissed-shopify-order:'+id)) return false;
    const order = this.findShopifyOrder(number, id);
    if (order) {
      if (order.deleted_at || order.current_step !== SALES_SUPPLEMENT) return false;
      // One later pass fills 运输方式 and 风机/气泵 from variant options on
      // orders whose first import only saw "Free Shipping".
      return (includeProducts && !Array.isArray(order.products)) || !order.shopify_source_refreshed_at || !order.shopify_variant_mapped_at;
    }
    return Boolean(orderNumberKey(number) || String(id || ''));
  }

  shopifyIdsToCheckForRefunds() {
    const ids = [
      ...this.all('orders').filter(row => !row.deleted_at).map(storedShopifyOrderId),
      ...this.all('shopify_order_intake').filter(row => !row.submitted_at).map(row => row.id)
    ];
    return new Set(ids.filter(id => /^gid:\/\/shopify\/Order\/\d+$/.test(id || '')));
  }

  shopifyLegacyNumbersToCheckForRefunds() {
    return new Set(this.all('orders').filter(order=>!order.deleted_at &&
      !order.shopify_order_id && !/^gid:\/\/shopify\/Order\/\d+$/.test(order.id || '') &&
      extractCustomerContacts(order.customer_info).emails.length
    ).map(order=>orderNumberKey(order.order_no)).filter(number=>/^\d+$/.test(number)));
  }

  archiveUnclaimedShopifyExtraCosts() {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const timestamp = now();
      const rows = this.all('orders').filter(order=>!order.deleted_at &&
        order.current_step===SALES_SUPPLEMENT && order.shopify_order_id && onlyShopifyExtraCosts(order));
      for (const order of rows) {
        this.put('orders',{...order,deleted_at:timestamp,updated_at:timestamp});
        this.closeOpenShopifyIntake(order.order_no,order.shopify_order_id,null,timestamp);
      }
      this.db.exec('COMMIT');
      return rows.length;
    } catch(error) {
      this.db.exec('ROLLBACK');
      this.tableCache.delete('orders');
      this.tableCache.delete('shopify_order_intake');
      throw error;
    }
  }

  archiveFullyRefundedShopifyOrder(source, {matchLegacy=false} = {}) {
    const id = source?.id;
    if (source?.displayFinancialStatus !== 'REFUNDED' || !/^gid:\/\/shopify\/Order\/\d+$/.test(id || '')) return 0;
    const dismissal = 'dismissed-shopify-order:' + id;
    if (!matchLegacy && this.meta(dismissal) === 'fully_refunded') return 0;
    const timestamp = now();
    let archived = 0;
    this.db.exec('begin immediate');
    try {
      this.setMeta(dismissal, 'fully_refunded');
      for (const order of this.all('orders')) {
        if (order.shopify_fully_refunded_at) continue;
        const localId = storedShopifyOrderId(order);
        const legacyMatch = matchLegacy && legacyShopifyOrderMatches(order, source);
        if (localId!==id && !legacyMatch) continue;
        this.put('orders', {
          ...order, deleted_at: order.deleted_at || timestamp,
          shopify_order_id: id,
          shopify_fully_refunded_at: timestamp, updated_at: timestamp
        });
        if (!order.deleted_at) archived++;
      }
      this.closeOpenShopifyIntake('', id, null, timestamp);
      this.db.exec('commit');
      return archived;
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', 'shopify_order_intake']) this.tableCache.delete(table);
      throw error;
    }
  }

  readOrderProducts(order, input, fail, { userId, draft = false } = {}) {
    const required = [SALESPERSON_DRAFT, SALES_SUPPLEMENT].includes(order.current_step) || order.products?.some(p=>p.workmanship) || Boolean(order.workmanship);
    if (input.products == null) {
      if (order.products?.length) fail('请提交每一行产品明细');
      return null;
    }
    if (!Array.isArray(input.products) || !input.products.length || input.products.length > 100) fail('请添加 1 至 100 个产品');
    const imported = Boolean(order.shopify_order_id);
    const uploads = new Set(this.all('order_images').filter(image => image.order_id === order.id &&
      String(image.object_path || '').includes('/product-image-') &&
      this.canReadDraftImage(userId, image.object_path, order)).map(image => image.object_path));
    return input.products.map((item, index) => {
      if (!item || typeof item !== 'object') fail('产品资料无效');
      const value = key => typeof item[key] === 'string' ? item[key].trim() : '';
      const name = value('product_name'), size = value('size'), requirements = value('requirements');
      const quantity = item.quantity == null || item.quantity === '' ? null : Number(item.quantity);
      const blower = normalizeBlowerChoice(value('blower'));
      const imageUrls = httpsUrls(item.image_urls || []);
      const paths = item.image_paths || [];
      if (!imageUrls || !Array.isArray(paths) || paths.length > 100 || paths.some(path => !uploads.has(path))) fail('第 '+(index+1)+' 行图片无效');
      const workmanship = value('workmanship');
      if (workmanship && !WORKMANSHIP.has(workmanship)) fail('第 '+(index+1)+' 行做工无效');
      if (draft) {
        return { ...(workmanship ? {workmanship} : {}), product_name:name, size, quantity:String(item.quantity ?? ''), requirements, blower,
          image_urls:imageUrls, image_paths:[...new Set(paths)] };
      }
      if (productNameReminder(name)) fail('第 '+(index+1)+' 行：'+PRODUCT_NAME_RULE);
      if (!blower) fail('请选择第 '+(index+1)+' 行的风机／气泵');
      if (!size || !requirements || !Number.isSafeInteger(quantity) || quantity < 1) {
        fail('请补齐第 '+(index+1)+' 行的尺寸、数量和下单要求');
      }
      if (!imported && !imageUrls.length && !paths.length) fail('请为第 '+(index+1)+' 行添加产品图片');
      if (required && !workmanship) fail('请选择第 '+(index+1)+' 行的做工');
      return {...(workmanship ? {workmanship} : {}),product_name:name,size,quantity,requirements,blower,image_urls:imageUrls,image_paths:[...new Set(paths)]};
    });
  }

  syncShopifyOrderMoney(source, money, { matchLegacy = false } = {}) {
    const id = source?.id;
    if (!id || !money.shopify_order_currency || source.displayFinancialStatus === 'REFUNDED') return false;
    const active = this.all('orders').filter(row => !row.deleted_at);
    let order = active.find(row => storedShopifyOrderId(row) === id);
    if (!order && matchLegacy) {
      const matches = active.filter(row => legacyShopifyOrderMatches(row, source));
      if (matches.length === 1) order = matches[0];
    }
    if (!order) return false;
    const { order_total_usd: usd, ...sourceAmounts } = money;
    const fields = { ...sourceAmounts, shopify_order_id: id };
    const sourceChanged = Object.entries(sourceAmounts).some(([key, value]) => order[key] !== value);
    if (money.shopify_order_partially_refunded) {
      if (usd != null) fields.order_total_usd = usd;
      // A manually converted net amount belongs to one specific refund snapshot.
      else if (sourceChanged) fields.order_total_usd = null;
    } else if (usd != null && (!present(order.order_total_usd) ||
        (order.shopify_order_currency === 'USD' && order.order_total_usd === order.shopify_order_total))) {
      fields.order_total_usd = usd;
    }
    if (Object.entries(fields).every(([key, value]) => order[key] === value)) return false;
    this.put('orders', { ...order, ...fields });
    return true;
  }

  shopifyDraft(row, timestamp = now()) {
    const quantity = Number(row?.quantity);
    const sourceImages = Array.isArray(row?.shopify_image_urls) ? row.shopify_image_urls : row?.image_urls;
    const images = httpsUrls((Array.isArray(sourceImages) ? sourceImages : []).filter(url => typeof url === 'string' && url.startsWith('https://'))) || [];
    const note = String(row?.abnormal_note || row?.requirements || '').trim();
    const country = classifyDestination(row?.destination_country || row?.country);
    return {
      order_no: String(row?.order_no || '').trim(),
      order_date: typeof row?.order_date === 'string' ? row.order_date : '',
      product_name: String(row?.product_name || '').trim(),
      shopify_product_name: String(row?.product_name || '').trim(),
      quantity: Number.isSafeInteger(quantity) && quantity >= 1 ? quantity : null,
      size: String(row?.size || '').trim(),
      customer_info: String(row?.customer_info || '').trim(),
      requirements: note,
      abnormal_note: note,
      blower: normalizeBlowerChoice(row?.blower),
      shipping_mode: SALES_SHIPPING.has(row?.shipping_mode) ? row.shipping_mode : null,
      shopify_image_urls: images,
      ...(Array.isArray(row.products) && row.products.length ? {products:row.products} : {}),
      shopify_order_id: String(row?.shopify_order_id || row?.id || '') || null,
      ...(row.shopify_order_currency ? {
        shopify_order_currency: row.shopify_order_currency,
        shopify_order_total: row.shopify_order_total,
        shopify_order_partially_refunded: row.shopify_order_partially_refunded,
        ...(present(row.order_total_usd) ? { order_total_usd: row.order_total_usd } : {})
      } : {}),
      destination_country: country.mainstream ? country.canonical : '',
      ...(country.mainstream ? { destination_risk: 'mainstream', destination_risk_acknowledged: false, destination_risk_acknowledged_at: null, destination_risk_acknowledged_by: null } : {}),
      business_id: null,
      business_user_id: null,
      business_name: '',
      created_by: null,
      inventory_mode: 'production',
      status: 'active',
      current_step: SALES_SUPPLEMENT,
      step_started_at: timestamp,
      step_deadline: null,
      created_at: timestamp,
      updated_at: timestamp
    };
  }

  applyLiveShopifyFields(order, draft) {
    const next = { ...order };
    for (const key of ['order_no', 'order_date', 'product_name', 'shopify_product_name', 'size', 'customer_info', 'requirements', 'abnormal_note', 'blower', 'shipping_mode', 'destination_country']) {
      if (present(draft[key])) next[key] = draft[key];
    }
    if (present(draft.quantity)) next.quantity = draft.quantity;
    if (Array.isArray(draft.products)) {
      const dismissed = new Set(order.dismissed_shopify_image_urls || []);
      next.products = draft.products.map(product=>({...product,image_urls:(product.image_urls||[]).filter(url=>!dismissed.has(url))}));
    }
    if (present(draft.shopify_image_urls)) {
      const dismissed = new Set((Array.isArray(order.dismissed_shopify_image_urls) ? order.dismissed_shopify_image_urls : []).filter(url => typeof url === 'string'));
      next.shopify_image_urls = dismissed.size ? draft.shopify_image_urls.filter(url => !dismissed.has(url)) : draft.shopify_image_urls;
    }
    if (draft.destination_risk === 'mainstream' && present(draft.destination_country)) {
      next.destination_risk = 'mainstream';
      next.destination_risk_acknowledged = false;
      next.destination_risk_acknowledged_at = null;
      next.destination_risk_acknowledged_by = null;
    }
    if (!next.shopify_order_id && draft.shopify_order_id) next.shopify_order_id = draft.shopify_order_id;
    if (!present(next.order_total_usd) && draft.shopify_order_currency) {
      next.shopify_order_currency = draft.shopify_order_currency;
      next.shopify_order_total = draft.shopify_order_total;
      next.shopify_order_partially_refunded = draft.shopify_order_partially_refunded;
      if (present(draft.order_total_usd)) next.order_total_usd = draft.order_total_usd;
    }
    return next;
  }

  closeOpenShopifyIntake(number, id, orderId, timestamp) {
    const key = orderNumberKey(number);
    const sourceId = String(id || '');
    for (const row of this.all('shopify_order_intake')) {
      if (row.submitted_at) continue;
      if (!((sourceId && row.id === sourceId) || (key && orderNumberKey(row.order_no) === key))) continue;
      this.put('shopify_order_intake', { ...row, submitted_at: timestamp, promoted_order_id: orderId });
    }
  }

  importShopifyOrder(row, options = {}) {
    if (row?.displayFinancialStatus === 'REFUNDED') {
      this.archiveFullyRefundedShopifyOrder({ ...row, id: row.shopify_order_id || row.id });
      return null;
    }
    if (row && onlyShopifyExtraCosts(row)) return null;
    const live = options.live !== false;
    this.db.exec('begin immediate');
    try {
      if (!row || !orderNumberKey(row.order_no) || this.meta('dismissed-shopify-order:'+(row.shopify_order_id || row.id || ''))) {
        this.db.exec('commit');
        return null;
      }
      const existing = this.findShopifyOrder(row.order_no, row.shopify_order_id || row.id);
      const timestamp = now();
      if (existing) {
        if (existing.deleted_at || existing.current_step !== SALES_SUPPLEMENT) {
          this.db.exec('commit');
          return null;
        }
        const draft = this.shopifyDraft(row, timestamp);
        if (!existing.shopify_source_refreshed_at) {
          const next = this.applyLiveShopifyFields(existing, draft);
          next.updated_at = timestamp;
          if (live) {
            next.shopify_source_refreshed_at = timestamp;
            next.shopify_variant_mapped_at = timestamp;
          }
          const saved = this.put('orders', next);
          this.closeOpenShopifyIntake(saved.order_no, saved.shopify_order_id, saved.id, timestamp);
          this.db.exec('commit');
          return saved;
        }
        if (!existing.shopify_variant_mapped_at || (!existing.products && draft.products)) {
          const next = { ...existing, updated_at: timestamp };
          if (!existing.products && draft.products) {
            const dismissed = new Set(existing.dismissed_shopify_image_urls || []);
            next.products = draft.products.map(product=>({...product,image_urls:product.image_urls.filter(url=>!dismissed.has(url))}));
          }
          if (draft.shipping_mode) next.shipping_mode = draft.shipping_mode;
          if (draft.blower) next.blower = draft.blower;
          if (live) next.shopify_variant_mapped_at = timestamp;
          const saved = this.put('orders', next);
          this.db.exec('commit');
          return saved;
        }
        this.db.exec('commit');
        return null;
      }
      const draft = this.shopifyDraft(row, timestamp);
      if (live) {
        draft.shopify_source_refreshed_at = timestamp;
        draft.shopify_variant_mapped_at = timestamp;
      }
      const order = this.put('orders', draft);
      this.put('order_events', { order_id: order.id, step_key: SALES_SUPPLEMENT, started_at: timestamp, created_at: timestamp });
      this.closeOpenShopifyIntake(order.order_no, order.shopify_order_id, order.id, timestamp);
      this.db.exec('commit');
      return order;
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', 'order_events', 'shopify_order_intake']) this.tableCache.delete(table);
      throw error;
    }
  }

  // Turns every intake row that was never submitted into 待业务员认领下单.
  // A claim no longer keeps the order off the salesperson list. Rows that
  // already have an orders record are only linked, not rewritten or deleted.
  promoteOpenShopifyIntake() {
    const result = { converted: [], already_present: [], skipped: [] };
    this.db.exec('begin immediate');
    try {
      const open = this.all('shopify_order_intake').filter(row => !row.submitted_at);
      for (const row of open) {
        if (this.meta('dismissed-shopify-order:' + row.id) || onlyShopifyExtraCosts(row)) {
          this.closeOpenShopifyIntake('', row.id, null, now());
          continue;
        }
        const key = orderNumberKey(row.order_no);
        if (!key) {
          result.skipped.push({ id: row.id, reason: 'missing_order_no' });
          continue;
        }
        const existing = this.findShopifyOrder(row.order_no, row.id);
        const timestamp = now();
        if (existing) {
          this.put('shopify_order_intake', { ...row, submitted_at: timestamp, promoted_order_id: existing.id });
          result.already_present.push({ id: existing.id, order_no: existing.order_no, intake_id: row.id });
          continue;
        }
        const order = this.put('orders', this.shopifyDraft(row, timestamp));
        this.put('order_events', { order_id: order.id, step_key: SALES_SUPPLEMENT, started_at: timestamp, created_at: timestamp });
        this.put('shopify_order_intake', { ...row, submitted_at: timestamp, promoted_order_id: order.id });
        result.converted.push({ id: order.id, order_no: order.order_no, intake_id: row.id });
      }
      this.db.exec('commit');
      return result;
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', 'order_events', 'shopify_order_intake']) this.tableCache.delete(table);
      throw error;
    }
  }

  salespersonOrder(userId, input = {}) {
    const profile = this.profile(userId);
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    if (!profile || profile.disabled_at) fail('请先登录', 401);
    if (profile.role !== 'business') fail('仅业务员可以新建下单', 403);
    if (input.action === 'draft') return this.draftSalespersonOrder(profile);
    if (input.action === 'list_drafts') return this.listSalespersonDrafts(userId);
    if (input.action === 'get_draft') {
      const order = this.salespersonDraftOrder(userId, input.id, fail);
      return { order, draft: this.savedSalespersonDraft(userId, order.id) };
    }
    if (input.action === 'save_draft') return this.saveSalespersonDraft(userId, input, fail);
    if (input.action === 'discard') return this.discardSalespersonOrder(profile, input, fail);
    if (input.action === 'place') return this.placeSalespersonOrder(profile, input, fail);
    fail('不支持的操作');
  }

  salespersonDraftOrder(userId, orderId, fail) {
    const order = this.all('orders').find(row => row.id === orderId && !row.deleted_at);
    if (!order || !(
      (order.current_step === SALESPERSON_DRAFT && order.salesperson_draft === true && order.created_by === userId) ||
      (order.current_step === SALES_SUPPLEMENT && order.shopify_order_id)
    )) fail('订单已提交或草稿不可用', 409);
    return order;
  }

  savedSalespersonDraft(userId, orderId) {
    const row = this.db.prepare('select data, updated_at from salesperson_order_drafts where user_id=? and order_id=?').get(userId, orderId);
    return row ? { ...JSON.parse(row.data), updated_at: row.updated_at } : null;
  }

  listSalespersonDrafts(userId) {
    const orders = new Map(this.all('orders').filter(order => !order.deleted_at &&
      ((order.current_step === SALESPERSON_DRAFT && order.created_by === userId) ||
       (order.current_step === SALES_SUPPLEMENT && order.shopify_order_id))).map(order => [order.id, order]));
    const rows = this.db.prepare('select order_id, data, updated_at from salesperson_order_drafts where user_id=? order by updated_at desc').all(userId);
    return rows.flatMap(row => {
      const order = orders.get(row.order_id);
      if (!order) return [];
      const draft = JSON.parse(row.data);
      return [{ id:order.id, order_no:draft.order_no || order.order_no, product_name:draft.products.find(product => product.product_name)?.product_name || '',
        shopify:Boolean(order.shopify_order_id), updated_at:row.updated_at }];
    });
  }

  saveSalespersonDraft(userId, input, fail) {
    const order = this.salespersonDraftOrder(userId, input.id, fail);
    if (!Array.isArray(input.products)) fail('产品资料无效');
    const draft = {};
    for (const field of ['order_no', 'business_name', 'shipping_mode', 'customer_info']) {
      draft[field] = typeof input[field] === 'string' ? input[field] : '';
    }
    if (Object.hasOwn(input, 'order_total_usd')) {
      draft.order_total_usd = parseWeeklyStoredNumber(input.order_total_usd, false, '订单总金额（美元）');
    }
    draft.products = this.readOrderProducts(order, input, fail, { userId, draft:true });
    const data = json(draft);
    if (Buffer.byteLength(data) > 512 * 1024) fail('草稿内容过长', 413);
    const current = this.savedSalespersonDraft(userId, order.id);
    const { updated_at:previous, ...previousFields } = current || {};
    if (current && data === json(previousFields)) return { id:order.id, updated_at:previous };
    if ((input.draft_updated_at || '') !== (previous || '')) {
      fail('草稿已在其他窗口更新，请从「我的草稿」重新打开', 409);
    }
    const timestamp = new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();
    this.db.prepare('insert into salesperson_order_drafts values (?,?,?,?) on conflict(user_id,order_id) do update set data=excluded.data, updated_at=excluded.updated_at')
      .run(userId, order.id, data, timestamp);
    return { id: order.id, updated_at: timestamp };
  }

  assertCurrentSalespersonDraft(userId, input, fail) {
    if (!Object.hasOwn(input, 'draft_updated_at')) return;
    const current = this.savedSalespersonDraft(userId, input.id);
    if ((input.draft_updated_at || '') !== (current?.updated_at || '')) {
      fail('草稿已在其他窗口更新，请从「我的草稿」重新打开', 409);
    }
  }

  customerDirectory(userId, input = {}) {
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    const actor = this.profile(userId);
    const supervisor = this.isSupervisor(userId);
    if (!actor || actor.disabled_at || (!supervisor && actor.role !== 'business')) fail('没有客户管理权限', 403);
    const owner = String(this.accountById(userId)?.email || '').trim().toLowerCase();
    const all = supervisor || owner === CUSTOMER_OWNERS.Ella;
    const text = (record, key, limit) => {
      const value = typeof record[key] === 'string' ? record[key].trim() : '';
      if (value.length > limit) fail('客户资料内容过长');
      return value;
    };
    const ownerNames = Object.fromEntries(Object.entries(CUSTOMER_OWNERS).map(([name,email])=>[email,name]));
    if (input.action === 'list') {
      const query = text(input,'query',200).toLowerCase();
      const ownerFilter = Object.hasOwn(CUSTOMER_OWNERS,input.owner) ? CUSTOMER_OWNERS[input.owner] : '';
      const filters = [], values = [];
      if (!all || ownerFilter) {
        filters.push('c.owner=?');
        values.push(all ? ownerFilter : owner);
      }
      const from = text(input,'dateFrom',10), to = text(input,'dateTo',10);
      for (const [day,operator] of [[from,'>='],[to,'<=']]) {
        if (!day) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || this.db.prepare("SELECT date(?, '+0 days') AS day").get(day).day !== day) fail('录入日期无效');
        filters.push(CUSTOMER_DAY+' '+operator+' ?');
        values.push(day);
      }
      if (from && to && from > to) fail('开始日期不能晚于结束日期');
      const direction = input.sort === 'oldest' ? 'ASC' : 'DESC';
      const emailExists = 'EXISTS (SELECT 1 FROM customer_directory_emails e WHERE e.customer_id=c.id)';
      const pending = input.email_status === 'missing';
      filters.push(pending ? 'NOT '+emailExists : emailExists);
      if (query) {
        filters.push("(instr(lower(c.name),?) OR instr(lower(c.product),?) OR instr(lower(c.legacy),?) OR EXISTS (SELECT 1 FROM customer_directory_emails e WHERE e.customer_id=c.id AND instr(e.email,?)))");
        values.push(query,query,query,query);
      }
      const where = filters.length ? 'WHERE '+filters.join(' AND ') : '';
      const total = this.db.prepare('SELECT count(*) AS total FROM customer_directory c '+where).get(...values).total;
      const page = Math.min(Math.max(1,Number.isSafeInteger(input.page) ? input.page : 1), Math.max(1,Math.ceil(total/30)));
      const rows = this.db.prepare("SELECT c.*, (SELECT group_concat(email,'\n') FROM customer_directory_emails e WHERE e.customer_id=c.id) AS email FROM customer_directory c "+where+' ORDER BY '+CUSTOMER_DAY+' '+direction+','+CUSTOMER_TIME+' '+direction+',c.id '+direction+' LIMIT 30 OFFSET ?').all(...values,(page-1)*30);
      return { page,total,canViewAll:all,canImport:supervisor,canDelete:supervisor,owners:all?Object.keys(CUSTOMER_OWNERS):[],customers:rows.map(row=>({
        id:row.id,name:row.name,email:row.email || '',owner:ownerNames[row.owner] || (row.owner===owner?'我':'业务员'),
        source:row.source,created_at:row.created_at,product:row.product,notes:row.notes,legacy:JSON.parse(row.legacy),canEdit:supervisor||row.owner===owner
      })) };
    }
    const put = this.db.prepare('INSERT INTO customer_directory(id,owner,name,name_key,source,created_at,product,notes,legacy) VALUES(?,?,?,?,?,?,?,?,?)');
    const putEmail = this.db.prepare('INSERT OR IGNORE INTO customer_directory_emails(email,customer_id) VALUES(?,?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      let result;
      if (input.action === 'import') {
        if (!supervisor) fail('仅主管可以导入客户',403);
        if (!Array.isArray(input.customers) || !input.customers.length || input.customers.length > 50000) fail('导入行数无效');
        let inserted=0, existing=0, withoutEmail=0;
        const find = this.db.prepare('SELECT 1 FROM customer_directory WHERE id=?');
        for (const item of input.customers) {
          if (!item || typeof item!=='object') fail('客户导入资料不完整');
          const ownerEmail = Object.hasOwn(CUSTOMER_OWNERS,item.owner) ? CUSTOMER_OWNERS[item.owner] : '';
          const name = text(item,'name',1000);
          const legacy = Object.fromEntries(['code','alias','phone','country','region','originalSource','category','type'].map(key=>[key,text(item,key,2000)]));
          const date = text(item,'created_at',40);
          if (!ownerEmail || !name || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(item.emails) || item.emails.length > CUSTOMER_EMAIL_LIMIT || item.emails.some(email=>typeof email!=='string'||email.length>254||!CUSTOMER_EMAIL.test(email))) fail('客户导入资料不完整');
          const emails = [...new Set(item.emails.map(email=>email.toLowerCase()))];
          const product = text(item,'product',2000);
          const id = 'legacy-'+createHash('sha256').update(JSON.stringify([ownerEmail,name,date,legacy,product,emails])).digest('hex');
          if (find.get(id)) { existing++; continue; }
          put.run(id,ownerEmail,name,customerNameKey(name),CUSTOMER_SOURCES.has(legacy.originalSource)?legacy.originalSource:'其他',date,product,'',json(legacy));
          for (const email of emails) putEmail.run(email,id);
          if (!emails.length) withoutEmail++;
          inserted++;
        }
        result = {inserted,existing,withoutEmail};
      } else if (input.action === 'delete') {
        if (!supervisor) fail('仅主管可以删除客户',403);
        const id = text(input,'id',100);
        if (!id) fail('请选择要删除的客户');
        this.db.prepare('DELETE FROM customer_directory_emails WHERE customer_id=?').run(id);
        const deleted = this.db.prepare('DELETE FROM customer_directory WHERE id=?').run(id);
        if (!deleted.changes) fail('客户不存在或已删除',404);
        result = { id, deleted:true };
      } else if (input.action === 'save') {
        const id = text(input,'id',100);
        const current = id ? this.db.prepare('SELECT * FROM customer_directory WHERE id=?').get(id) : null;
        if (id && (!current || (!supervisor && current.owner!==owner))) fail('客户不存在或无编辑权限',404);
        const name = text(input,'name',1000), source = text(input,'source',30);
        const multiple = Object.hasOwn(input,'emails');
        const submitted = multiple?input.emails:[input.email];
        if (!Array.isArray(submitted) || submitted.length>CUSTOMER_EMAIL_LIMIT) fail('每位客户最多可填写 '+CUSTOMER_EMAIL_LIMIT+' 个邮箱');
        const emails=submitted.map(value=>typeof value==='string'?value.trim().toLowerCase():'');
        if (!name || !CUSTOMER_SOURCES.has(source)) fail('请填写客户名称、有效邮箱和客户来源');
        if (!emails.length || emails.some(email=>email.length>254||!CUSTOMER_EMAIL.test(email))) fail('请填写至少一个有效邮箱，并检查每个邮箱的格式');
        if (new Set(emails).size!==emails.length) fail('同一个客户的邮箱不能重复');
        const nameKey = customerNameKey(name);
        const existingEmails = current ? this.db.prepare('SELECT email FROM customer_directory_emails WHERE customer_id=? ORDER BY email').all(id).map(row=>row.email) : [];
        const findConflicts = this.db.prepare(`
            SELECT c.owner,c.created_at FROM customer_directory_emails e
            JOIN customer_directory c ON c.id=e.customer_id
            WHERE e.email=? AND c.id<>? ORDER BY c.owner,c.created_at,c.id
        `);
        for (const email of emails.filter(email=>!existingEmails.includes(email))) {
          const conflicts = findConflicts.all(email,id);
          if (conflicts.length) {
            const registrations = conflicts.map(({owner:registeredOwner,created_at})=>{
              let name=ownerNames[registeredOwner];
              if (!name) {
                const profile=this.all('profiles').find(row=>String(row.email||'').toLowerCase()===registeredOwner);
                name=this.issueDisplayName(profile?.id,registeredOwner);
              }
              return name+'（'+customerEntryLabel(created_at)+'）';
            });
            const address=multiple&&emails.length>1?'邮箱 '+email+' ':'该邮箱';
            fail(address+'已由 '+registrations.join('、')+' 登记，请联系对应负责人核对。',409);
          }
        }
        let product, notes;
        if (Object.hasOwn(input,'product_notes')) {
          const combined = text(input,'product_notes',10001);
          const previous = [current?.product,current?.notes].filter(Boolean).join('\n').trim();
          [product,notes] = current && combined===previous ? [current.product,current.notes] : [combined,''];
        } else {
          product = text(input,'product',2000);
          notes = text(input,'notes',8000);
        }
        const contact = current ? JSON.parse(current.legacy) : {};
        if (source==='其他') {
          const original=String(contact.originalSource||'').trim();
          const savedDetail=contact.sourceDetail||(!CUSTOMER_SOURCES.has(original)?original:'');
          const detail=Object.hasOwn(input,'source_detail')?text(input,'source_detail',2000):savedDetail;
          if (!detail || detail==='其他' || detail==='其它') fail('请填写具体的客户来源');
          contact.sourceDetail=detail;
        } else {
          delete contact.sourceDetail;
        }
        for (const key of ['phone','country']) {
          if (Object.hasOwn(input,key)) contact[key] = text(input,key,2000);
        }
        const savedId = id || randomUUID();
        if (current) {
          this.db.prepare('UPDATE customer_directory SET name=?,name_key=?,source=?,product=?,notes=?,legacy=? WHERE id=?').run(name,nameKey,source,product,notes,json(contact),id);
          const removed=multiple?existingEmails.filter(email=>!emails.includes(email)):[];
          if (!multiple && existingEmails.length && !existingEmails.includes(emails[0])) removed.push(existingEmails[0]);
          const removeEmail=this.db.prepare('DELETE FROM customer_directory_emails WHERE customer_id=? AND email=?');
          for(const email of removed)removeEmail.run(id,email);
        } else {
          put.run(savedId,owner,name,nameKey,source,now(),product,notes,json(contact));
        }
        for(const email of emails)putEmail.run(email,savedId);
        result = { id:savedId };
      } else fail('不支持的客户操作');
      this.db.exec('COMMIT');
      return result;
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  draftSalespersonOrder(profile) {
    const timestamp = now();
    const saved = this.put('orders', {
      created_by: profile.id,
      current_step: SALESPERSON_DRAFT,
      salesperson_draft: true,
      status: 'active',
      inventory_mode: 'production',
      order_no: '',
      product_name: '',
      business_name: '',
      step_started_at: timestamp,
      step_deadline: null,
      created_at: timestamp,
      updated_at: timestamp
    });
    return { id: saved.id };
  }

  discardSalespersonOrder(profile, input, fail) {
    const order = this.all('orders').find(row => row.id === input.id);
    if (!order || order.deleted_at || order.current_step !== SALESPERSON_DRAFT || order.created_by !== profile.id) fail('草稿不存在', 404);
    if (this.savedSalespersonDraft(profile.id, order.id)) fail('草稿已保存', 409);
    this.remove('order_images', this.all('order_images').filter(row => row.order_id === order.id).map(row => row.id));
    this.remove('order_events', this.all('order_events').filter(row => row.order_id === order.id).map(row => row.id));
    this.remove('orders', [order.id]);
    return { id: order.id, discarded: true };
  }

  placeSalespersonOrder(profile, input, fail) {
    const order = this.all('orders').find(row => row.id === input.id);
    if (!order || order.deleted_at || order.current_step !== SALESPERSON_DRAFT || order.salesperson_draft !== true || order.created_by !== profile.id) fail('请重新打开新建下单', 409);
    this.assertCurrentSalespersonDraft(profile.id, input, fail);
    const products = this.readOrderProducts(order,input,fail,{ userId:profile.id });
    const value = key => typeof input[key] === 'string' ? input[key].trim() : '';
    const orderNo = value('order_no');
    const product = value('product_name');
    const quantity = Number(input.quantity);
    const businessName = value('business_name');
    const shipping = value('shipping_mode');
    const blower = normalizeBlowerChoice(value('blower'));
    const customer = value('customer_info');
    const note = products ? (order.abnormal_note || '') : value('abnormal_note');
    const hasUploadedImage = this.all('order_images').some(row => row.order_id === order.id && String(row.object_path || '').includes('/product-image-'));
    if (isPurelyNumericOrderNumber(orderNo)) fail('自定义订单号' + CUSTOM_ORDER_NUMBER_RULE);
    if (customer && customerInfoReminder(customer)) fail(customerInfoReminder(customer), 400);
    const nameReminder = productNameReminder(product);
    if (!products && nameReminder) fail(nameReminder, 400);
    if (!orderNo || !orderNo.replace(/^#/, '') || (!products && (!product || !hasUploadedImage || !Number.isSafeInteger(quantity) || quantity < 1)) || !SALESPERSON_NAMES.includes(businessName) || !SALES_SHIPPING.has(shipping) || (!products && !blower) || !customer || (!products && !note)) {
      fail('请补齐自定义订单号、产品名称、图片、数量、业务员、运输方式、风机／气泵、客户信息和订单备注');
    }
    if (this.all('orders').some(row => row.id !== order.id && orderNumberKey(row.order_no) === orderNumberKey(orderNo))) fail('订单号已存在', 409);
    const order_total_usd = requiredOrderAmount(input.order_total_usd, '订单总金额（美元）');
    if (!products && !WORKMANSHIP.has(input.workmanship)) fail('请选择做工');
    const owners = this.businessOwnersForName(businessName);
    const timestamp = now();
    const next = {
      ...order,
      order_no: orderNo,
      order_total_usd,
      equipment_by_choice:true,
      ...(!products ? {workmanship:input.workmanship} : {}),
      product_name: product,
      quantity,
      size: value('size'),
      customer_info: customer,
      abnormal_note: note,
      requirements: note,
      blower,
      shipping_mode: shipping,
      business_name: businessName,
      business_id: owners.length === 1 ? owners[0].id : null,
      business_user_id: null,
      current_step: FOLLOWER_CREATE,
      salesperson_draft: false,
      salesperson_shared: true,
      step_started_at: timestamp,
      step_deadline: null,
      updated_at: timestamp,
      status: 'active',
      inventory_mode: 'production',
      created_by: profile.id
    };
    // 新建下单 matches salesperson 下单: it does not stamp 后台下单时间.
    delete next.order_date;
    delete next.shopify_order_id;
    delete next.shopify_shared;
    delete next.shopify_image_urls;
    if (products) Object.assign(next,productOrderSummary(products));
    this.db.exec('begin immediate');
    try {
      const saved = this.put('orders', next);
      for (const event of this.all('order_events').filter(row => row.order_id === order.id && !row.completed_at)) {
        this.put('order_events', { ...event, completed_at: timestamp, completed_by: profile.id });
      }
      this.put('order_events', { order_id: saved.id, step_key: FOLLOWER_CREATE, started_at: timestamp, created_at: timestamp });
      this.db.prepare('delete from salesperson_order_drafts where order_id=?').run(order.id);
      this.db.exec('commit');
      return { id: saved.id, current_step: saved.current_step };
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', 'order_events']) this.tableCache.delete(table);
      throw error;
    }
  }

  shopifyHandoff(userId, input = {}) {
    const profile = this.profile(userId);
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    if (!profile || profile.disabled_at) fail('请先登录', 401);
    const order = this.all('orders').find(row => row.id === input.id);
    if (!order || order.deleted_at) fail('订单不存在', 404);
    if (input.action === 'assign_factory') return this.assignFollowerFactory(userId, order, input, fail);
    if (input.action === 'place') return this.placeShopifyOrder(profile, order, input, fail);
    if (input.action === 'create') return this.createShopifyOrder(userId, profile, order, input, fail);
    fail('不支持的操作');
  }

  assignFollowerFactory(userId, order, input, fail) {
    if (!this.canReadAllOrders(userId)) fail('仅主管和跟单可以选择并保存工厂', 403);
    if (order.current_step !== FOLLOWER_CREATE) fail('订单已不在待跟单创建订单', 409);
    const known = new Set([...BUILTIN_FOLLOWER_FACTORIES,...this.all('partners')
      .filter(partner=>partner.kind==='factory'&&partner.active!==false).map(partner=>String(partner.name||'').trim())]);
    const perProduct=Object.hasOwn(input,'product_factories');
    const readFactory = choice => {
      const factory = correctedFactoryName(typeof choice?.factory_name==='string' ? choice.factory_name.trim() : '');
      if (!factory || factory.length>120) {
        if (choice?.manual_factory===true) fail('请输入工厂名称，最多 120 字',400);
        fail(perProduct?'请为每个产品选择工厂':'请选择工厂',400);
      }
      if (!known.has(factory) && choice?.manual_factory!==true) fail('请选择已有工厂',400);
      return factory;
    };
    const products=Array.isArray(order.products)?order.products:[];
    if (perProduct && (!Array.isArray(input.product_factories) || products.length<2 || input.product_factories.length!==products.length)) {
      fail('请为每个产品选择工厂',400);
    }
    if (perProduct && input.expected_order_updated_at!==(order.updated_at||'')) fail('订单已更新，请刷新后重新选择工厂',409);
    const factories=perProduct?input.product_factories.map(readFactory):[readFactory(input)];
    if (!perProduct && products.length>1 && products.some(product=>product.factory_name)) fail('订单已更新，请刷新后逐项选择工厂',409);
    const assignments=(perProduct||products.some(product=>product.product_id))?products.map((product,index)=>({
      ...product,product_id:product.product_id||randomUUID(),factory_name:factories[perProduct?index:0]
    })):null;
    const saved = this.put('orders', { ...order, factory_name: factories[0], updated_at: now(), ...(assignments?{products:assignments}:{}) });
    return { id: saved.id, factory_name: saved.factory_name, current_step: saved.current_step, ...(assignments?{products:saved.products}:{}) };
  }

  placeShopifyOrder(profile, order, input, fail) {
    if (profile.role !== 'business') fail('仅业务员可以下单', 403);
    if (order.current_step !== SALES_SUPPLEMENT) fail('订单已不在待业务员认领下单', 409);
    this.assertCurrentSalespersonDraft(profile.id, input, fail);
    const products = this.readOrderProducts(order,input,fail,{ userId:profile.id });
    const value = key => typeof input[key] === 'string' ? input[key].trim() : '';
    const orderNo = value('order_no') || String(order.order_no || '').trim();
    const product = value('product_name');
    const quantity = Number(input.quantity);
    const businessName = value('business_name');
    const shipping = value('shipping_mode');
    const blower = normalizeBlowerChoice(value('blower'));
    const customer = value('customer_info');
    const note = products ? (order.abnormal_note || '') : value('abnormal_note');
    const suppliedImages = input.image_urls != null || input.shopify_image_urls != null;
    const urls = suppliedImages ? httpsUrls(input.image_urls ?? input.shopify_image_urls) : (httpsUrls(order.shopify_image_urls) || []);
    const hasUploadedImage = this.all('order_images').some(row => row.order_id === order.id && String(row.object_path || '').includes('/product-image-'));
    if (suppliedImages && urls === null) fail('图片地址须为 HTTPS 链接');
    if (customer && customerInfoReminder(customer)) fail(customerInfoReminder(customer), 400);
    const importedName = String(order.shopify_product_name || order.product_name || '').trim();
    const nameReminder = productNameReminder(product);
    if (!products && nameReminder) fail(nameReminder, 400);
    if (!orderNo || !SALESPERSON_NAMES.includes(businessName) || (products ? Boolean(shipping && !SALES_SHIPPING.has(shipping)) : (!product || !(urls?.length || hasUploadedImage) || !Number.isSafeInteger(quantity) || quantity < 1 || !SALES_SHIPPING.has(shipping) || !blower || !customer || !note))) {
      fail('请补齐订单号、产品名称、图片、数量、业务员、运输方式、风机／气泵、客户信息和订单备注');
    }
    if (this.all('orders').some(row => row.id !== order.id && orderNumberKey(row.order_no) === orderNumberKey(orderNo))) fail('订单号已存在', 409);
    const order_total_usd = requiredOrderAmount(Object.hasOwn(input, 'order_total_usd') ? input.order_total_usd : order.order_total_usd, '订单总金额（美元）');
    if (!products && !WORKMANSHIP.has(input.workmanship)) fail('请选择做工');
    const owners = this.businessOwnersForName(businessName);
    const timestamp = now();
    this.db.exec('begin immediate');
    try {
      const saved = this.put('orders', {
        ...order,
        order_no: orderNo,
        order_total_usd,
        equipment_by_choice:true,
        ...(!products ? {workmanship:input.workmanship} : {}),
        product_name: product,
        shopify_product_name: importedName,
        quantity,
        size: value('size') || order.size || '',
        customer_info: customer,
        abnormal_note: note,
        requirements: products ? (order.requirements || '') : note,
        blower,
        shipping_mode: shipping,
        shopify_image_urls: urls || [],
        business_name: businessName,
        business_id: owners.length === 1 ? owners[0].id : null,
        business_user_id: null,
        current_step: FOLLOWER_CREATE,
        step_started_at: timestamp,
        step_deadline: null,
        updated_at: timestamp,
        ...(products ? productOrderSummary(products) : {})
      });
      for (const event of this.all('order_events').filter(row => row.order_id === order.id && !row.completed_at)) {
        this.put('order_events', { ...event, completed_at: timestamp, completed_by: profile.id });
      }
      this.put('order_events', { order_id: saved.id, step_key: FOLLOWER_CREATE, started_at: timestamp, created_at: timestamp });
      this.db.prepare('delete from salesperson_order_drafts where order_id=?').run(order.id);
      this.db.exec('commit');
      return { id: saved.id, current_step: saved.current_step };
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', 'order_events']) this.tableCache.delete(table);
      throw error;
    }
  }

  createShopifyOrder(userId, profile, order, input, fail) {
    if (profile.role !== 'follower') fail('仅跟单可以创建订单', 403);
    if (order.current_step !== FOLLOWER_CREATE) fail('订单已不在待跟单创建订单', 409);
    const assignedFactory = String(order.factory_name || '').trim();
    if (!assignedFactory) fail('请先选择并保存工厂，再创建订单。', 400);
    const value = key => typeof input[key] === 'string' ? input[key].trim() : '';
    const requestedFactory = correctedFactoryName(value('factory_name'));
    if (requestedFactory && requestedFactory !== assignedFactory) fail('工厂已保存，请通过更换工厂修改', 400);
    const orderNo = value('order_no');
    const products = Array.isArray(order.products) && order.products.length ? order.products : null;
    const summary = products ? productOrderSummary(products) : null;
    const product = summary ? summary.product_name : value('product_name');
    const size = summary ? summary.size : value('size');
    const customer = value('customer_info');
    const businessName = value('business_name');
    const quantity = summary ? summary.quantity : Number(input.quantity);
    if (customer && customerInfoReminder(customer)) fail(customerInfoReminder(customer), 400);
    if (!orderNo || (!products && (!product || !size || !Number.isSafeInteger(quantity) || quantity < 1)) || !customer || !SALESPERSON_NAMES.includes(businessName) || !value('destination_country')) {
      fail('请按新建订单补齐订单号、产品名称、尺寸、数量、客户信息、目的国家和负责业务员');
    }
    if (this.all('orders').some(row => row.id !== order.id && orderNumberKey(row.order_no) === orderNumberKey(orderNo))) fail('订单号已存在', 409);
    const shipping = value('shipping_mode');
    if (shipping && shipping !== 'other' && !ORDER_SHIPPING_MODES.has(shipping)) fail('发货方式不正确');
    const inventory = value('inventory_mode') === 'stock' ? 'stock' : 'production';
    const needsRendering = input.needs_rendering === true || input.needs_rendering === 'true';
    const expectedStep = inventory === 'stock' ? 'shipping_selection' : needsRendering ? 'rendering' : 'production';
    if (input.current_step !== expectedStep) fail('下一阶段不正确，请刷新订单', 409);
    // Use the Beijing creation date while waiting. Factory confirmation resets it to the actual order date.
    const timestamp = now();
    const orderDate = beijingOrderDate(new Date(timestamp));
    const currentStep = inventory === 'stock' ? expectedStep : 'business_placed';
    const stepDeadline = inventory === 'stock' ? new Date(Date.parse(timestamp) + 86400000).toISOString() : null;
    const lineFactories=products?.map(product=>product.factory_name||'')||[];
    if (lineFactories.some(Boolean)&&lineFactories.some(name=>!name)) fail('请先为每个产品选择工厂',400);
    const names = [...new Set((lineFactories.some(Boolean)?lineFactories:[assignedFactory, ...(Array.isArray(input.factory_names) ? input.factory_names : []), requestedFactory])
      .map(name => correctedFactoryName(String(name || '').trim())).filter(Boolean))];
    let next = {
      ...order,
      order_no: orderNo,
      order_date: orderDate,
      product_name: product,
      size,
      quantity,
      customer_info: customer,
      blower: summary ? summary.blower : normalizeBlowerChoice(order.blower) || normalizeBlowerChoice(value('blower')) || order.blower || '',
      requirements: value('requirements'),
      business_name: businessName,
      inventory_mode: inventory,
      needs_rendering: needsRendering,
      split_shipping: input.split_shipping === true || input.split_shipping === 'true',
      shipping_mode: !shipping || shipping === 'other' ? null : shipping,
      sea_region: value('sea_region') || null,
      overseas_method: value('overseas_method') || null,
      factory_name: names[0] || null,
      destination_country: value('destination_country'),
      destination_risk: input.destination_risk,
      destination_risk_acknowledged: input.destination_risk_acknowledged === true || input.destination_risk_acknowledged === 'true',
      destination_risk_acknowledged_at: input.destination_risk_acknowledged_at || null,
      destination_risk_acknowledged_by: input.destination_risk_acknowledged_by || null,
      current_step: currentStep,
      step_started_at: timestamp,
      step_deadline: stepDeadline,
      created_by: userId,
      updated_at: timestamp,
      status: 'active'
    };
    if (Object.hasOwn(input, 'duty_prepaid')) {
      next.duty_prepaid = input.duty_prepaid === true || input.duty_prepaid === 'true';
      next.duty_prepaid_note = value('duty_prepaid_note') || null;
    }
    next = this.normalizeOrderOwner(this.normalizeOrderDestination(next, userId, order), { business_name: businessName });
    if (order.shopify_order_id) next.shopify_order_id = order.shopify_order_id;
    else delete next.shopify_order_id;
    if (order.shopify_image_urls) next.shopify_image_urls = order.shopify_image_urls;
    else delete next.shopify_image_urls;
    this.db.exec('begin immediate');
    try {
      const saved = this.put('orders', next);
      for (const event of this.all('order_events').filter(row => row.order_id === order.id && !row.completed_at)) {
        this.put('order_events', { ...event, completed_at: timestamp, completed_by: userId });
      }
      this.put('order_events', { order_id: saved.id, step_key: currentStep, started_at: saved.step_started_at, deadline_at: saved.step_deadline, created_at: timestamp });
      if (inventory !== 'stock') {
        for (const factory_name of names) {
          this.put('order_factories', { order_id: saved.id, factory_name, started_at: null, deadline_at: null });
        }
      }
      this.db.exec('commit');
      return { id: saved.id, current_step: saved.current_step };
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', 'order_events', 'order_factories']) this.tableCache.delete(table);
      throw error;
    }
  }

  salespersonCanRevise(order) {
    return Boolean(order && !order.deleted_at && order.current_step !== SALES_SUPPLEMENT && order.current_step !== SALESPERSON_DRAFT);
  }

  // Removes one product image the salesperson can already add: an uploaded
  // /product-image- file, or one Shopify https URL. The order step is unchanged
  // and merchandisers are not notified. Dismissed Shopify URLs stay off the
  // order even when a later sales_supplement refresh sends them again.
  removeSalespersonProductImage(userId, input = {}) {
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    const profile = this.profile(userId);
    if (!profile || profile.disabled_at) fail('请先登录', 401);
    const order = this.all('orders').find(row => row.id === input.id);
    if (!order || order.deleted_at) fail('订单不存在', 404);
    if (!this.canEditSalespersonProductImages(userId, order)) fail('仅能删除自己可补充订单上的产品图片', 403);
    const objectPath = typeof input.object_path === 'string' ? input.object_path.trim() : '';
    const imageUrl = typeof input.image_url === 'string' ? input.image_url.trim() : '';
    if (Boolean(objectPath) === Boolean(imageUrl)) fail('请指定要删除的产品图片');
    if (objectPath) {
      if (!this.canUploadShopifyProductImage(userId, objectPath) || objectPath.split('/')[0] !== String(order.id)) fail('不能删除这张产品图片', 403);
      const rows = this.all('order_images').filter(row => row.order_id === order.id && row.object_path === objectPath && String(row.object_path).includes('/product-image-'));
      if (!rows.length) fail('图片不存在', 404);
      this.remove('order_images', rows.map(row => row.id));
      return { id: order.id, object_path: objectPath, removed: true };
    }
    let parsed;
    try { parsed = new URL(imageUrl); } catch { parsed = null; }
    if (!parsed || parsed.protocol !== 'https:') fail('图片地址须为 HTTPS 链接');
    const urls = Array.isArray(order.shopify_image_urls) ? order.shopify_image_urls : [];
    const legacy = Array.isArray(order.image_urls) ? order.image_urls : [];
    if (!urls.includes(imageUrl) && !legacy.includes(imageUrl)) fail('图片不存在', 404);
    const dismissed = [...new Set([...(Array.isArray(order.dismissed_shopify_image_urls) ? order.dismissed_shopify_image_urls : []), imageUrl])];
    const next = {
      ...order,
      shopify_image_urls: urls.filter(url => url !== imageUrl),
      dismissed_shopify_image_urls: dismissed,
      updated_at: now()
    };
    if (Array.isArray(order.image_urls)) next.image_urls = legacy.filter(url => url !== imageUrl);
    const saved = this.put('orders', next);
    return { id: saved.id, image_url: imageUrl, shopify_image_urls: saved.shopify_image_urls, removed: true };
  }

  // The order's own salesperson can change the same fields they filled at 下单,
  // both while the order waits at 待跟单创建订单 and after 创建订单.
  updateSalespersonSupplement(userId, input = {}) {
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    const profile = this.profile(userId);
    if (!profile || profile.disabled_at) fail('请先登录', 401);
    const order = this.all('orders').find(row => row.id === input.id);
    if (!order || order.deleted_at) fail('订单不存在', 404);
    if (!this.salespersonCanRevise(order)) fail('请先完成下单', 409);
    if (profile.role !== 'business' || !this.ownsOrder(userId, order)) fail('仅订单业务员可以修改补充信息', 403);
    const products = this.readOrderProducts(order,input,fail,{ userId });
    const value = key => typeof input[key] === 'string' ? input[key].trim() : '';
    const orderNo = value('order_no') || String(order.order_no || '').trim();
    const product = value('product_name');
    const quantity = Number(input.quantity);
    const businessName = value('business_name');
    const shipping = value('shipping_mode');
    const blower = normalizeBlowerChoice(value('blower'));
    const customer = value('customer_info');
    const note = products ? (order.abnormal_note || '') : value('abnormal_note');
    const shippingAllowed = SALES_SHIPPING.has(shipping) || (shipping && shipping === String(order.shipping_mode || '') && ORDER_SHIPPING_MODES.has(shipping));
    if (order.salesperson_shared === true && !order.shopify_order_id && isPurelyNumericOrderNumber(orderNo)) fail('自定义订单号' + CUSTOM_ORDER_NUMBER_RULE);
    if (customer && customerInfoReminder(customer)) fail(customerInfoReminder(customer), 400);
    const nameReminder = productNameReminder(product);
    if (!products && nameReminder) fail(nameReminder, 400);
    if (!orderNo || !SALESPERSON_NAMES.includes(businessName) || (products ? (order.shopify_order_id ? Boolean(shipping && !shippingAllowed) : (!shippingAllowed || !customer)) : (!product || !Number.isSafeInteger(quantity) || quantity < 1 || !shippingAllowed || !blower || !customer || !note))) {
      fail('请补齐订单号、产品名称、数量、业务员、运输方式、风机／气泵、客户信息和订单备注');
    }
    if (this.all('orders').some(row => row.id !== order.id && orderNumberKey(row.order_no) === orderNumberKey(orderNo))) fail('订单号已存在', 409);
    const owners = this.businessOwnersForName(businessName);
    const timestamp = now();
    const next = {
      ...order,
      ...(Object.hasOwn(input, 'order_total_usd') && (present(input.order_total_usd) || present(order.order_total_usd))
        ? { order_total_usd: requiredOrderAmount(input.order_total_usd, '订单总金额（美元）') } : {}),
      order_no: orderNo,
      product_name: product,
      quantity,
      size: value('size'),
      customer_info: customer,
      abnormal_note: note,
      blower,
      shipping_mode: shipping,
      business_name: businessName,
      business_id: owners.length === 1 ? owners[0].id : null,
      business_user_id: null,
      updated_at: timestamp
    };
    if (products) {
      const priorProducts=order.products||[];
      if (priorProducts.some(product=>product.product_id)) {
        const byId=new Map(priorProducts.filter(product=>product.product_id).map(product=>[product.product_id,product]));
        const awaitingFactory=order.current_step===FOLLOWER_CREATE;
        const hasIds=input.products.some(product=>Object.hasOwn(product,'product_id'));
        products.forEach((product,index)=>{
          let previous=byId.get(input.products[index].product_id);
          if (!hasIds) {
            const candidates=[...byId.values()].filter(line=>line.product_name===product.product_name);
            if (candidates.length===1) previous=candidates[0];
          }
          product.product_id=previous?.product_id||randomUUID();
          product.factory_name=previous?.factory_name||(awaitingFactory?null:order.factory_name);
          byId.delete(product.product_id);
        });
        if (awaitingFactory) next.factory_name=products.every(product=>product.factory_name)?products[0].factory_name:null;
      }
      Object.assign(next,productOrderSummary(products));
    }
    // A changed choice invalidates only that line's saved equipment.
    if (order.equipment_by_choice && order.order_equipment) {
      const before = order.products?.length ? order.products : [order];
      const after = products || [next];
      const retained = {};
      const keys = orderProductKeys(order,before);
      const previous = new Map(keys.map(({key},i)=>[key,i]));
      orderProductKeys(next,after).forEach(({key},i)=>{
        const old = previous.get(key);
        if (old===undefined || before[old].blower!==after[i].blower) return;
        const saved = order.order_equipment[key] || order.order_equipment[keys[old].fallback];
        if (saved) retained[key]=saved;
      });
      next.order_equipment=retained;
    }
    if (!products && (order.current_step === FOLLOWER_CREATE || order.requirements === order.abnormal_note)) next.requirements = note;
    this.db.exec('begin immediate');
    try {
      const saved = this.put('orders', next);
      this.notifyOrderSupplement(saved, order);
      this.db.exec('commit');
      return { id: saved.id, current_step: saved.current_step };
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', USER_NOTIFICATIONS]) this.tableCache.delete(table);
      throw error;
    }
  }

  // Salesperson 修改/补充信息 still notifies merchandisers. A changed 订单号 is
  // the same event, except the supervisor is not a recipient for that change.
  notifyOrderSupplement(order, previous = null) {
    const orderNumberChanged = previous != null && orderNumberKey(previous.order_no) !== orderNumberKey(order.order_no);
    const recipients = this.all('profiles').filter(row => row.role === 'follower' && !row.disabled_at && !(orderNumberChanged && this.isSupervisor(row.id))).map(row => row.id);
    if (!recipients.length) return { notifications: [] };
    const orderNo = String(order.order_no || '').trim() || '未编号';
    const title = '订单信息更新';
    const body = `订单 ${orderNo} 的补充信息已更新，请查看。`;
    const contact = extractCustomerContacts(order.customer_info);
    const leaked = contact.emails.some(email => body.toLowerCase().includes(email) || title.toLowerCase().includes(email))
      || contact.phones.some(phone => phone.length >= 7 && (body.includes(phone) || title.includes(phone)));
    if (leaked) throw Object.assign(Error('通知不能包含客户联系方式'), { status: 400 });
    return this.createNotifications({
      user_ids: recipients,
      title,
      body,
      kind: 'order_info_update',
      order_id: order.id
    });
  }

  shopifyIntake(userId, input) {
    const profile = this.profile(userId);
    const fail = (message, status = 400) => { throw Object.assign(Error(message), {status}); };
    if (profile?.role !== 'business' || profile.disabled_at) fail('仅业务员可以处理导入订单',403);
    const table = 'shopify_order_intake';
    const records = this.all(table);
    if (input.action === 'list') return {orders:records
      .filter(row=>!row.submitted_at && (!row.claimed_by || row.claimed_by === userId))
      .map(({claimed_by,...row})=>({...row,claimed:claimed_by===userId}))
      .sort((a,b)=>b.order_date.localeCompare(a.order_date))};
    if (!['claim','submit'].includes(input.action)) fail('不支持的操作');
    this.db.exec('begin immediate');
    try {
      const row = this.all(table).find(record=>record.id===input.id);
      if (!row || row.submitted_at || (row.claimed_by && row.claimed_by !== userId)) fail('订单已被其他业务员认领或提交',409);
      if (input.action === 'claim') {
        const claimed = this.put(table,{...row,claimed_by:userId});
        this.db.exec('commit');
        return {...claimed,claimed:true};
      }
      if (row.claimed_by !== userId) fail('请先认领订单',403);
      if (this.all('orders').some(order=>orderNumberKey(order.order_no)===orderNumberKey(row.order_no))) fail('订单号已存在',409);
      const value = key => typeof input[key]==='string' ? input[key].trim() : '';
      const orderDate=value('order_date'), quantity=Number(input.quantity);
      const shippingMode=value('shipping_mode'), blower=value('blower');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate) || !Number.isFinite(Date.parse(orderDate)) ||
        new Date(orderDate).toISOString().slice(0,10)!==orderDate || !Number.isSafeInteger(quantity) || quantity<1 ||
        !value('product_name') || !value('size') || !value('customer_info') ||
        !BLOWER_OPTIONS.includes(blower) || !['domestic_sea','domestic_express'].includes(shippingMode)) {
        fail('请补齐日期、产品名称、数量、尺寸、客户地址、风机／气泵和运输方式');
      }
      const urls=value('image_urls').split(/\s+/).filter(Boolean);
      if (urls.length>100 || urls.some(url=>{try{return new URL(url).protocol!=='https:'}catch{return true}})) fail('图片地址须为 HTTPS 链接');
      const timestamp=now();
      const order=this.put('orders',{
        order_no:row.order_no,order_date:orderDate,product_name:value('product_name'),quantity,size:value('size'),
        customer_info:value('customer_info'),requirements:value('requirements'),blower,equipment_by_choice:true,shipping_mode:shippingMode,
        shopify_image_urls:[...new Set(urls)],created_by:userId,business_id:userId,
        business_name:this.issueDisplayName(userId,profile.email),created_at:timestamp,updated_at:timestamp,
        current_step:'business_placed',step_started_at:timestamp,step_deadline:null,inventory_mode:'production',status:'active'
      });
      this.put('order_events',{order_id:order.id,step_key:'business_placed',started_at:timestamp,created_at:timestamp});
      this.put(table,{...row,submitted_at:timestamp});
      this.db.exec('commit');
      return {id:order.id};
    } catch(error) {
      this.db.exec('rollback');
      for (const name of [table,'orders','order_events']) this.tableCache.delete(name);
      throw error;
    }
  }

  orderIssues(userId, input = {}) {
    const profile = this.profile(userId);
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    if (!profile) fail('请先登录', 401);
    const follower = this.isFollower(userId), action = input.action || 'summary';
    const orders = new Map(this.visibleRows('orders', userId).map(order => [order.id, order]));
    const visible = issue => orders.has(issue.order_id);
    const reads = new Map(this.all('order_issue_reads').filter(row => row.user_id === userId).map(row => [row.issue_id, row.sequence]));
    const decorate = issue => ({ ...issue, creator_name: this.issueDisplayName(issue.created_by, issue.creator_email), messages: issue.messages.map(message => ({ ...message, author_name: this.issueDisplayName(message.author_id, message.author_email, message.author_role) })), unread: (reads.get(issue.id) || 0) < issue.sequence && issue.messages.some(message => message.sequence > (reads.get(issue.id) || 0) && message.author_id !== userId), order_no: orders.get(issue.order_id)?.order_no || '', business_name: orders.get(issue.order_id)?.business_name || '', can_close: this.ownsOrder(userId, orders.get(issue.order_id)) && issue.status !== 'closed', can_reply: issue.status !== 'closed' && (follower || this.ownsOrder(userId, orders.get(issue.order_id))), can_remind: follower && issue.status === 'waiting_business' });
    const afterSales = input.category === 'after_sales';
    if (input.category && !afterSales) fail('不支持的问题分类');
    const all = this.all('order_issues').filter(issue => (issue.category === 'after_sales') === afterSales);
    if (action === 'eligible_orders' && afterSales) {
      const factories = [...new Set(this.all('partners')
        .filter(partner => partner.kind === 'factory' && partner.active !== false)
        .map(partner => String(partner.name || '').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
      return { factories, orders: [...orders.values()]
        .filter(order => this.issueCanCreate(userId, order))
        .sort((a, b) => String(b.order_date || '').localeCompare(String(a.order_date || '')))
        .map(order => ({ id: order.id, order_no: order.order_no, product_name: order.product_name })) };
    }
    if (action === 'summary') {
      const summaryRows = !afterSales && input.include_after_sales === true
        ? this.all('order_issues').filter(issue => issue.category !== 'after_sales' || issue.status !== 'closed')
        : all;
      const issues = summaryRows.filter(issue => visible(issue) && !orders.get(issue.order_id).deleted_at).map(decorate).filter(issue => afterSales || issue.status !== 'closed' || issue.unread).sort((a,b) => b.updated_at.localeCompare(a.updated_at));
      return { ...(afterSales ? { can_create: profile.role === 'business' } : {}), total: issues.filter(issue => issue.status !== 'closed').length, issues: issues.map(({ messages, ...issue }) => ({ ...issue, subject: messages[0]?.body || '', preview: messages.filter(message => message.kind === 'message').at(-1)?.body || '' })) };
    }
    if (action === 'order') {
      const order = orders.get(input.order_id);
      if (!order || order.deleted_at) fail('订单不存在', 404);
      return { can_create: this.issueCanCreate(userId, order), issues: all.filter(issue => issue.order_id === order.id && visible(issue)).map(decorate).sort((a,b) => b.created_at.localeCompare(a.created_at)) };
    }
    const timestamp = now();
    const content = () => {
      if (typeof input.body !== 'string' || !input.body.trim() || input.body.trim().length > 5000) fail('请填写问题或回复内容，最多 5000 字');
      return input.body.trim();
    };
    if (action === 'create') {
      const order = orders.get(input.order_id);
      if (!this.issueCanCreate(userId, order)) fail('只能为自己负责的订单提交问题', 403);
      if (typeof input.request_id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.request_id)) fail('提交标识无效，请重试');
      const id = userId + (afterSales ? ':after_sales:' : ':') + input.request_id, existing = all.find(issue => issue.id === id);
      if (existing) { if (!visible(existing)) fail('问题不存在或无权访问', 404); return decorate(existing); }
      const body = content();
      const factory = correctedFactoryName(typeof input.factory === 'string' ? input.factory.trim() : '');
      if (afterSales && (!factory || factory.length > 120)) fail('请填写工厂名称，最多 120 字');
      const issue = { id, ...(afterSales ? { category: 'after_sales', factory } : {}), order_id: order.id, created_by: userId, creator_email: profile.email, status: 'waiting_follower', sequence: 1, created_at: timestamp, updated_at: timestamp, messages: [{ id: randomUUID(), sequence: 1, author_id: userId, author_email: profile.email, author_role: profile.role, kind: 'message', body, created_at: timestamp }] };
      this.put('order_issues', issue);
      return decorate(issue);
    }
    const issue = all.find(row => row.id === input.issue_id);
    if (!issue || !visible(issue)) fail('问题不存在或无权访问', 404);
    if (action === 'read') {
      const sequence = Number(input.sequence);
      if (!Number.isInteger(sequence) || sequence < 0 || sequence > issue.sequence) fail('已读位置无效');
      this.put('order_issue_reads', { id: userId + ':' + issue.id, user_id: userId, issue_id: issue.id, sequence: Math.max(reads.get(issue.id) || 0, sequence) });
      return { ok: true };
    }
    if (issue.status === 'closed') {
      if (action === 'close' && this.ownsOrder(userId, orders.get(issue.order_id))) return decorate(issue);
      fail('问题已结束，不能继续操作', 409);
    }
    if (orders.get(issue.order_id).deleted_at) fail('订单已删除，无法操作', 409);
    let body, status = issue.status, kind = 'message';
    if (action === 'reply') { body = content(); status = follower ? 'waiting_business' : 'waiting_follower'; }
    else if (action === 'close') {
      if (!this.ownsOrder(userId, orders.get(issue.order_id))) fail('只有当前负责该订单的业务员可以结束问题', 403);
      status = 'closed'; kind = 'closed'; body = afterSales ? '业务员已确认售后解决' : '业务员已确认解决，结束问题';
    } else if (action === 'remind') {
      if (!follower || status !== 'waiting_business') fail('请先回复问题，再提醒业务员结束', 403);
      const previous = issue.messages.filter(message => message.kind === 'reminder').at(-1);
      if (previous && Date.now() - Date.parse(previous.created_at) < 60000) fail('提醒已发送，请稍后再试', 429);
      kind = 'reminder'; body = afterSales ? '售后如已解决，请点击“确认解决”；仍需处理请继续回复' : '问题如已解决，请点击“结束问题”；仍需处理请继续回复';
    } else fail('不支持的问题操作');
    const sequence = issue.sequence + 1;
    const updated = { ...issue, status, sequence, updated_at: timestamp, ...(status === 'closed' ? { closed_at: timestamp, closed_by: userId } : {}), messages: [...issue.messages, { id: randomUUID(), sequence, author_id: userId, author_email: profile.email, author_role: profile.role, kind, body, created_at: timestamp }] };
    this.put('order_issues', updated);
    return decorate(updated);
  }


  weeklyReportAccess(userId) {
    const profile = this.profile(userId);
    if (!profile || profile.disabled_at) return null;
    if (this.isSupervisor(userId)) return 'view';
    if (profile.role !== 'business') return null;
    if (this.isWeeklyReportElla(userId)) return 'view';
    return 'submit';
  }

  isWeeklyReportElla(userId) {
    const profile = this.profile(userId);
    const email = String(this.accountById(userId)?.email || profile?.email || '').trim().toLowerCase();
    const aliases = {
      'sales@inflatable-zone.com': 'Ella',
      'sherry@inflatable-zone.com': 'Sherry',
      'demi@inflatable-zone.com': 'Demi',
      'rayna@inflatable-zone.com': 'Rayna'
    };
    if (email === 'sales@inflatable-zone.com') return true;
    return [aliases[email], profile?.business_name, profile?.display_name, profile?.name]
      .filter(value => typeof value === 'string' && value.trim())
      .some(value => value.trim().toLowerCase() === 'ella');
  }

  weeklyReportView(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      salesperson_name: row.salesperson_name || this.issueDisplayName(row.user_id),
      week_start: row.week_start,
      week_end: row.week_end,
      inquiries: row.inquiries ?? null,
      ai_inquiries: row.ai_inquiries ?? null,
      calls: row.calls ?? null,
      unpaid_orders: row.unpaid_orders ?? null,
      performance: row.performance ?? null,
      body: String(row.body || ''),
      note: String(row.note || ''),
      updated_at: row.updated_at || null
    };
  }

  listWeeklyReports(userId, access) {
    const visible = this.all(WEEKLY_REPORTS).filter(row => row?.week_start && (access === 'view' || row.user_id === userId));
    const reports = visible.map(row => this.weeklyReportView(row)).sort((a, b) => a.week_start.localeCompare(b.week_start) || String(a.salesperson_name).localeCompare(String(b.salesperson_name), 'zh-CN'));
    return { access, week: beijingWeekRange(new Date()), viewer_id: userId, reports };
  }

  saveWeeklyReport(userId, access, body) {
    if (access !== 'submit') throw Object.assign(Error('只能查看周报，不能保存'), { status: 403 });
    const week = String(body?.week_start || '').trim() ? weeklyThursday(String(body.week_start).trim()) : beijingWeekRange(new Date());
    const id = `${userId}:${week.week_start}`;
    const existing = this.all(WEEKLY_REPORTS).find(row => row.id === id);
    const inquiries = parseWeeklyStoredNumber(body?.inquiries, true, '后台询盘');
    const aiInquiries = Object.hasOwn(body, 'ai_inquiries') ? parseWeeklyStoredNumber(body.ai_inquiries, true, 'AI 询盘') : existing?.ai_inquiries ?? null;
    const calls = parseWeeklyStoredNumber(body?.calls, true, '电话');
    const unpaidOrders = parseWeeklyStoredNumber(body?.unpaid_orders, true, '下单未付');
    const performance = parseWeeklyStoredNumber(body?.performance, false, '业绩');
    const text = String(body?.body ?? '').trim();
    if (text.length > 8000) throw Object.assign(Error('周报内容过长'), { status: 400 });
    if (inquiries == null && aiInquiries == null && calls == null && unpaidOrders == null && performance == null && !text) {
      throw Object.assign(Error(EMPTY_WEEKLY_REPORT_MESSAGE), { status: 400 });
    }
    const note = Object.hasOwn(body, 'note') ? this.parseWeeklyReportNote(body.note) : String(existing?.note || '');
    const saved = this.put(WEEKLY_REPORTS, {
      id,
      user_id: userId,
      salesperson_name: this.issueDisplayName(userId),
      week_start: week.week_start,
      week_end: week.week_end,
      inquiries,
      ai_inquiries: aiInquiries,
      calls,
      unpaid_orders: unpaidOrders,
      performance,
      body: text,
      note,
      created_at: existing?.created_at || now(),
      updated_at: now()
    });
    return { access, report: this.weeklyReportView(saved) };
  }

  parseWeeklyReportNote(note) {
    if (typeof note !== 'string' || note.length > 8000) throw Object.assign(Error('备注最多 8000 字'), { status: 400 });
    return note.trim();
  }

  saveWeeklyReportNote(userId, access, body) {
    if (access !== 'submit') throw Object.assign(Error('只能查看周报，不能保存'), { status: 403 });
    const existing = this.all(WEEKLY_REPORTS).find(row => row.id === body.id && row.user_id === userId);
    if (!existing) throw Object.assign(Error('周报不存在或无权编辑'), { status: 404 });
    const saved = this.put(WEEKLY_REPORTS, { ...existing, note: this.parseWeeklyReportNote(body.note), updated_at: now() });
    return { access, report: this.weeklyReportView(saved) };
  }

  weeklyReport(userId, body = {}) {
    const access = this.weeklyReportAccess(userId);
    if (!access) throw Object.assign(Error('没有周报权限'), { status: 403 });
    const action = String(body?.action || '');
    if (action === 'list') return this.listWeeklyReports(userId, access);
    if (action === 'save') return this.saveWeeklyReport(userId, access, body);
    if (action === 'save_note') return this.saveWeeklyReportNote(userId, access, body);
    throw Object.assign(Error('不支持的周报操作'), { status: 400 });
  }

  // Write API for in-process features (order supplements today, weekly-report
  // reminders later). There is no browser route for this method.
  //
  // store.createNotifications({
  //   user_ids: [id, ...],   // or user_id: id. One row is stored per user.
  //   title,                  // required
  //   body,                   // required. content is accepted as an alias.
  //   kind,                   // optional type string. type is accepted as an alias.
  //   order_id,               // optional. Omit it for notifications that are not about an order.
  //   unread                  // optional, defaults to true. read:true stores it already read.
  // })
  // Callers must not put phone numbers, email addresses, or other customer
  // contact details in title or body. Returns { notifications }.
  createNotifications(input = {}) {
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    const rawIds = Array.isArray(input.user_ids) ? input.user_ids : input.user_id != null ? [input.user_id] : [];
    const userIds = [...new Set(rawIds.map(id => String(id ?? '').trim()).filter(Boolean))];
    if (!userIds.length) fail('请指定通知接收人');
    const title = String(input.title ?? '').trim();
    const body = String(input.body ?? input.content ?? '').trim();
    if (!title) fail('请填写通知标题');
    if (!body) fail('请填写通知内容');
    if (title.length > 80) fail('通知标题过长');
    if (body.length > 500) fail('通知内容过长');
    const kind = String(input.kind ?? input.type ?? '').trim();
    if (kind.length > 40) fail('通知类型过长');
    const orderId = input.order_id == null || String(input.order_id).trim() === '' ? null : String(input.order_id).trim();
    const unread = !(input.unread === false || input.read === true);
    for (const id of userIds) if (!this.profile(id)) fail('通知接收人不存在', 404);
    const timestamp = now();
    const created = [];
    // A savepoint works both on its own and inside the supplement transaction.
    this.db.exec('savepoint user_notifications');
    try {
      for (const user_id of userIds) {
        created.push(this.put(USER_NOTIFICATIONS, {
          user_id, title, body, kind: kind || null, order_id: orderId, unread,
          read_at: unread ? null : timestamp, created_at: timestamp
        }));
      }
      this.db.exec('release user_notifications');
    } catch (error) {
      this.db.exec('rollback to user_notifications');
      this.db.exec('release user_notifications');
      this.tableCache.delete(USER_NOTIFICATIONS);
      throw error;
    }
    return { notifications: created };
  }

  userNotifications(userId, input = {}) {
    const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
    const profile = this.profile(userId);
    if (!profile || profile.disabled_at) fail('请先登录', 401);
    const action = String(input.action || 'list');
    const mine = () => this.all(USER_NOTIFICATIONS).filter(row => row.user_id === userId);
    const newest = (rows) => rows.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)));
    const unreadCount = rows => rows.filter(row => row.unread !== false).length;
    if (action === 'list') {
      const sorted = newest(mine());
      const unread = sorted.filter(row => row.unread !== false);
      const recentRead = sorted.filter(row => row.unread === false).slice(0, 30);
      const notifications = newest([...unread, ...recentRead]);
      return { unread_count: unread.length, notifications };
    }
    if (action === 'mark_read') {
      const ids = new Set((Array.isArray(input.ids) ? input.ids : input.id ? [input.id] : []).map(id => String(id)));
      const orderId = input.order_id ? String(input.order_id) : '';
      const timestamp = now();
      let updated = 0;
      for (const row of mine()) {
        if (row.unread === false) continue;
        if (!ids.has(String(row.id)) && !(orderId && String(row.order_id) === orderId)) continue;
        this.put(USER_NOTIFICATIONS, { ...row, unread: false, read_at: timestamp });
        updated += 1;
      }
      return { updated, unread_count: unreadCount(mine()) };
    }
    if (action === 'create') fail('通知只能由服务端功能创建', 403);
    fail('不支持的操作');
  }

  homeCoreSnapshot(userId) {
    if (this.isFinance(userId)) return {profile:{id:userId,role:'finance'},orders:[],profiles:[],partners:[]};
    const supervisor = this.isSupervisor(userId);
    return {
      profile: this.profile(userId) || null,
      orders: this.visibleRows('orders', userId),
      profiles: supervisor ? this.all('profiles') : this.all('profiles').filter(row => row.id === userId),
      partners: this.all('partners').filter(row => row.active !== false)
    };
  }

  homeRelationsSnapshot(userId) {
    return {
      images: this.visibleRows('order_images', userId).filter(row => String(row.object_path || '').includes('/delivery-proof-')),
      tracking_events: this.visibleRows('order_events', userId).filter(row => String(row.note || '').startsWith('tracking:')),
      active_events: this.visibleRows('order_events', userId).filter(row => !row.completed_at),
      factories: this.visibleRows('order_factories', userId),
      shipments: this.visibleRows('order_shipments', userId)
    };
  }

  homeSnapshot(userId) {
    return { ...this.homeCoreSnapshot(userId), ...this.homeRelationsSnapshot(userId) };
  }

  query(table, url, rangeHeader = '', sourceRows = this.all(table)) {
    const ignored = new Set(['select', 'order', 'limit', 'offset']);
    let rows = sourceRows.filter(row => [...url.searchParams].every(([key, value]) => ignored.has(key) || matches(row, key, value)));
    const order = url.searchParams.get('order');
    if (order) {
      const clauses = order.split(',').map(value => { const [field, direction = 'asc'] = value.split('.'); return { field, direction }; });
      rows.sort((a, b) => { for (const { field, direction } of clauses) { const cmp = String(a[field] ?? '').localeCompare(String(b[field] ?? '')); if (cmp) return direction === 'desc' ? -cmp : cmp; } return 0; });
    }
    const offset = Number(url.searchParams.get('offset') || 0);
    let limit = Number(url.searchParams.get('limit') || 0);
    const range = /^(\d+)-(\d+)$/.exec(rangeHeader || '');
    if (range) { rows = rows.slice(Number(range[1]), Number(range[2]) + 1); }
    else { if (offset) rows = rows.slice(offset); if (limit) rows = rows.slice(0, limit); }
    return rows.map(row => project(row, url.searchParams.get('select')));
  }

  createFollowerOrder(userId, input) {
    if (!this.isFollower(userId)) throw Object.assign(Error('没有操作权限'), { status: 403 });
    const { id, factory_names, ...fields } = input;
    const names = [...new Set([fields.factory_name, ...(Array.isArray(factory_names) ? factory_names : [])]
      .map(value => correctedFactoryName(String(value || '').trim())).filter(Boolean))];
    const stock = fields.inventory_mode === 'stock';
    const timestamp = now();
    const step = stock ? 'shipping_selection' : 'business_placed';
    this.db.exec('begin immediate');
    try {
      const duplicate = this.all('orders').some(order => orderNumberKey(order.order_no) === orderNumberKey(fields.order_no));
      if (!String(fields.order_no || '').trim()) throw Object.assign(Error('请填写订单号'), { status: 400 });
      if (duplicate) throw Object.assign(Error('订单号已存在'), { status: 409 });
      if (!WORKMANSHIP.has(fields.workmanship)) throw Object.assign(Error('请选择做工'), {status:400});
      const [order] = this.mutate('orders', 'POST', new URL('http://local/rest/v1/orders'), {
        ...fields, factory_name: names[0] || null, created_by: userId, current_step: step,
        step_started_at: timestamp, step_deadline: stock ? new Date(Date.parse(timestamp) + 86400000).toISOString() : null
      }, userId);
      this.put('order_events', { order_id: order.id, step_key: step, started_at: timestamp, deadline_at: order.step_deadline, created_at: timestamp });
      if (!stock) for (const factory_name of names) this.put('order_factories', { order_id: order.id, factory_name, started_at: null, deadline_at: null });
      this.db.exec('commit');
      return { id: order.id, current_step: step };
    } catch (error) {
      this.db.exec('rollback');
      for (const table of ['orders', 'order_events', 'order_factories']) this.tableCache.delete(table);
      throw error;
    }
  }

  savePartner(row,previous) {
    const name=typeof row.name==='string'?row.name.trim():'';
    if (!name||!['factory','forwarder'].includes(row.kind)|| (previous && (row.id!==previous.id || row.kind!==previous.kind)))
      throw Object.assign(Error('请检查工厂或货代名称及类型'),{status:400});
    const next=correctedFactoryRecord('partners',{...row,name,active:row.active!==false});
    if (next.kind==='forwarder' && isMark(name)) next.name='Mark';
    if (this.all('partners').some(p=>(!previous && p.id===next.id) ||
      (p.id!==next.id && p.kind===next.kind && p.name?.trim()===next.name && p.active!==false && next.active)))
      throw Object.assign(Error('该名称已存在，请勿重复添加'),{status:409});
    return this.put('partners',next);
  }

  mutate(table, method, url, body, userId, prefer = '', rangeHeader = '') {
    if (!['orders','partners'].includes(table)||!['POST','PATCH'].includes(method)||this.db.isTransaction) {
      return this.mutateRows(table,method,url,body,userId,prefer,rangeHeader);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result=this.mutateRows(table,method,url,body,userId,prefer,rangeHeader);
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      this.tableCache.delete(table);
      throw error;
    }
  }

  mutateRows(table, method, url, body, userId, prefer = '', rangeHeader = '') {
    if (table === 'shopify_order_intake') throw Object.assign(Error('请通过 Shopify 订单认领接口操作'), {status:403});
    if (['order_issues', 'order_issue_reads'].includes(table)) throw Object.assign(Error('问题记录只能通过订单问题接口访问'), { status: 403 });
    if (RETIRED_FEATURE_TABLES.has(table)) throw Object.assign(Error('该历史功能已停用'), { status: 403 });
    if (method === 'GET') return this.query(table, url, rangeHeader, this.visibleRows(table, userId));
    if (table === 'orders' && ['POST', 'PATCH'].includes(method) &&
        (Array.isArray(body) ? body : [body]).some(row => row && (Object.hasOwn(row, 'order_equipment') || Object.hasOwn(row, 'equipment_by_choice') ||
          ORDER_MONEY_FIELDS.some(field => Object.hasOwn(row, field))))) {
      throw Object.assign(Error('请通过订单金额或运费表单保存'), { status: 403 });
    }
    const follower = this.isFollower(userId);
    const supervisor = this.isSupervisor(userId);
    const partnerEditor = table==='partners' && this.internalResourcePermissions(userId).can_edit;
    if (table==='partners' && !partnerEditor) throw Object.assign(Error('仅主管和跟单可管理工厂及货代'),{status:403});
    const resourceEditor = table === 'internal_resource_tables' && this.internalResourcePermissions(userId).can_edit;
    const shopifyProductImage = method === 'POST' && table === 'order_images' && this.shopifyProductImagePost(userId, body);
    if (method !== 'GET' && table === 'internal_resource_tables' && !resourceEditor) throw Object.assign(Error('没有修改权限'), { status: 403 });
    if (method !== 'GET' && !follower && !partnerEditor && !resourceEditor && !(table === 'profiles' && supervisor) && !shopifyProductImage) throw Object.assign(Error('没有修改权限'), { status: 403 });
    if (method !== 'GET' && table === 'profiles' && !supervisor) throw Object.assign(Error('仅主管可以修改账号权限'), { status: 403 });
    if (method === 'POST' && table === 'internal_resource_tables') {
      if (!['inventory', 'logistics'].includes(body?.resource_key)) {
        throw Object.assign(Error('Invalid workbook key'), { status: 400 });
      }
      const row = correctedFactoryRecord(table,{ ...body, created_at: body.created_at || now() });
      const result = this.db.prepare(
        'insert into records(table_name,record_id,data) values(?,?,?) on conflict(table_name,record_id) do nothing'
      ).run(table, row.resource_key, json(row));
      if (result.changes === 0) {
        throw Object.assign(Error('Workbook already exists. Reopen it before saving.'), { status: 409 });
      }
      this.tableCache.delete(table);
      return [row];
    }
    if (method === 'POST') {
      const input = Array.isArray(body) ? body : [body];
      if(table==='order_shipments'&&input.some(row=>shippingRequiresFinancials(row?.shipped_at))){
        throw Object.assign(Error('请通过分批发货表单完成操作'),{status:400});
      }
      const created = input.map(value => {
        const row = { ...value };
        if (!row.id && !['app_settings', 'internal_resource_tables'].includes(table)) row.id = randomUUID();
        if (!row.created_at) row.created_at = now();
        if (table === 'orders') {
          this.assertShopifyHandoffWritable(null, row);
          if (!row.created_by) row.created_by = userId;
          const normalized = this.preserveShopifyIdentity(this.normalizeOrderOwner(this.normalizeOrderDestination(row, userId), value));
          const reminder = customerInfoReminder(normalized.customer_info);
          if (reminder) throw Object.assign(Error(reminder), { status: 400 });
          if (normalized.products?.length) {
            if (!Array.isArray(normalized.products) || normalized.products.some(p=>!BLOWER_OPTIONS.includes(p?.blower))) {
              throw Object.assign(Error('请为每件产品选择风机／气泵'),{status:400});
            }
            normalized.blower=productOrderSummary(normalized.products).blower;
          } else if (!BLOWER_OPTIONS.includes(normalized.blower)) throw Object.assign(Error('请选择风机／气泵'), {status:400});
          normalized.equipment_by_choice=true;
          if (normalized !== row) {
            for (const key of Object.keys(row)) delete row[key];
            Object.assign(row, normalized);
          }
        }
        if (table === 'order_images' && !row.uploaded_by) row.uploaded_by = userId;
        if (table === 'partners') return this.savePartner(row);
        return this.put(table, row);
      });
      return created;
    }
    // Mutations must operate on complete matched records. A projected row may
    // omit its identity, and unrelated absent keys must never compare equal.
    const mutationUrl = new URL(url);
    mutationUrl.searchParams.delete('select');
    let matchesRows = this.query(table, mutationUrl);
    if (method === 'PATCH') return matchesRows.map(row => {
      if (table === 'orders') this.assertShopifyHandoffWritable(row, body);
      let next = { ...row, ...body };
      if (table === 'partners' && ['id','kind','name','active'].some(key=>Object.hasOwn(body,key))) {
        return project(this.savePartner(next,row),url.searchParams.get('select'));
      }
      if (table === 'orders') {
        if (Object.hasOwn(body,'workmanship') && (row.products?.length || !WORKMANSHIP.has(body.workmanship))) {
          throw Object.assign(Error('请按产品选择有效的做工'),{status:400});
        }
        if (Object.hasOwn(body,'products') && row.equipment_by_choice) throw Object.assign(Error('请通过业务员下单详情修改产品'),{status:400});
        if (Object.hasOwn(body,'blower') && body.blower!==row.blower) {
          if (row.products?.length) throw Object.assign(Error('请按产品修改风机／气泵'),{status:400});
          if (!BLOWER_OPTIONS.includes(body.blower)) throw Object.assign(Error('请选择风机／气泵'),{status:400});
          next.equipment_by_choice=true;
          next.order_equipment={};
        }
        if (next.id!==row.id) throw Object.assign(Error('不能修改订单记录 ID'),{status:400});
        const startsShipping=SHIPPING_START_STEPS.has(row.current_step) &&
          ((!row.shipped_at&&next.shipped_at)||SHIPPING_STARTED_STEPS.has(next.current_step));
        if(startsShipping&&shippingRequiresFinancials(next.shipped_at||new Date())){
          throw Object.assign(Error('请通过发货表单完成操作'),{status:400});
        }
        next = this.preserveShopifyIdentity(this.normalizeOrderOwner(this.normalizeOrderDestination(next, userId, row), body), row);
        if (row.factory_name && next.factory_name!==row.factory_name && Array.isArray(row.products) && row.products.some(product=>product.factory_name===row.factory_name)) {
          if (!String(next.factory_name||'').trim()) throw Object.assign(Error('请为该工厂负责的产品指定新工厂'),{status:400});
          next.products=row.products.map(product=>product.factory_name===row.factory_name?{...product,factory_name:next.factory_name}:product);
        }
      }
      const saved = this.put(table, next);
      return project(table === 'orders' ? this.visibleOrderMoney(saved, userId) : saved, url.searchParams.get('select'));
    });
    if (method === 'DELETE') {
      if (table === 'orders') matchesRows.forEach(row => this.assertShopifyHandoffWritable(row, null));
      this.remove(table, matchesRows.map(row => row.id ?? row.key ?? row.resource_key));
      return matchesRows.map(row => project(table === 'orders' ? this.visibleOrderMoney(row, userId) : row, url.searchParams.get('select')));
    }
    return matchesRows;
  }

  normalizeOrderDestination(row, userId, previous = null) {
    const destination = classifyDestination(row.destination_country);
    if (!destination.input) return row;
    if (destination.mainstream) return {
      ...row,
      destination_country: destination.canonical,
      destination_risk: 'mainstream',
      destination_risk_acknowledged: false,
      destination_risk_acknowledged_at: null,
      destination_risk_acknowledged_by: null
    };
    const acknowledged = row.destination_risk_acknowledged === true || String(row.destination_risk_acknowledged) === 'true';
    if (!acknowledged) throw Object.assign(Error('该目的地属于非主流地址，请核查运费、关税和清关信息并确认'), { status: 400 });
    const sameAcknowledgement = previous?.destination_risk_acknowledged === true &&
      normalizeDestination(previous.destination_country) === normalizeDestination(destination.input);
    return {
      ...row,
      destination_country: destination.input,
      destination_risk: 'non_mainstream',
      destination_risk_acknowledged: true,
      destination_risk_acknowledged_at: sameAcknowledgement ? previous.destination_risk_acknowledged_at : now(),
      destination_risk_acknowledged_by: sameAcknowledgement ? previous.destination_risk_acknowledged_by : this.accountById(userId)?.email || userId
    };
  }

  importRows(table, rows) {
    if (!TABLES.includes(table)) throw Error('不支持的数据表');
    this.db.exec('begin immediate');
    try {
      rows.forEach(row => {
        const id = String(row.id ?? row.key ?? row.resource_key);
        const existingRaw = this.db.prepare('select data from records where table_name=? and record_id=?').get(table, id)?.data;
        const existing = existingRaw ? JSON.parse(existingRaw) : null;
        const stamp = value => String(value?.updated_at || value?.completed_at || value?.created_at || '');
        if (!existing || stamp(row) >= stamp(existing)) this.put(table, row);
      });
      this.db.exec('commit');
    }
    catch (error) { this.db.exec('rollback'); throw error; }
  }
}

export function isPublicRequest(pathname) {
  return pathname.startsWith('/auth/v1/') || [...PUBLIC_RPC].some(name => pathname.endsWith(`/rpc/${name}`));
}

// Keep the public response aligned with supabase-customer-tracking.sql.
const ORDER_FIELDS = ['order_no', 'business_name', 'current_step', 'step_started_at', 'step_deadline', 'order_date', 'shipping_mode', 'sea_region', 'overseas_method', 'forwarder_name', 'tracking_no', 'blower_tracking_no', 'split_shipping'];
const SHIPMENT_FIELDS = ['batch_name', 'quantity', 'shipping_mode', 'forwarder_name', 'sea_region', 'overseas_method', 'tracking_no', 'ocean_tracking_no', 'last_mile_tracking_no', 'blower_tracking_no', 'current_step', 'step_started_at', 'step_deadline', 'shipped_at', 'completed_at'];
const pick = (row, fields) => Object.fromEntries(fields.map(field => [field, row[field] ?? null]));
const compare = (fields) => (a, b) => {
  for (const field of fields) {
    const result = String(a[field] ?? '').localeCompare(String(b[field] ?? ''));
    if (result) return result;
  }
  return 0;
};
const eventsFor = (rows) => rows.sort(compare(['started_at', 'created_at', 'id'])).map(row => ({
  ...pick(row, ['step_key', 'started_at', 'deadline_at', 'completed_at']),
  tracking_no: String(row.note || '').startsWith('tracking:') ? row.note.slice(9) : null
}));

export function lookupCustomerTracking(store, value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || email.indexOf('@') <= 0) return { found: false };
  const emailPattern = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/g;
  const matches = store.all('orders').filter(row => !row.deleted_at && !['sales_supplement', 'follower_create'].includes(row.current_step) &&
    (String(row.customer_info || '').toLowerCase().match(emailPattern) || []).includes(email));
  matches.sort((a, b) => compare(['order_date', 'created_at'])(b, a));
  const order = matches[0];
  if (!order) return { found: false };
  const shipmentEvents = store.all('order_shipment_events');
  return {
    found: true,
    order: {
      ...pick(order, ORDER_FIELDS),
      customer_info: String(order.customer_info || '').replace(/\+?[0-9][0-9\s().-]{6,}[0-9]/g, ' ')
    },
    events: eventsFor(store.all('order_events').filter(row => row.order_id === order.id)),
    shipments: store.all('order_shipments').filter(row => row.order_id === order.id)
      .sort(compare(['created_at', 'id'])).map(row => ({
        ...pick(row, SHIPMENT_FIELDS),
        events: eventsFor(shipmentEvents.filter(event => event.shipment_id === row.id))
      }))
  };
}
