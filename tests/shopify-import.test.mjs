import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { TencentDataStore, shopifyLineSummary, shopifyShippingChoice, shopifyBlowerChoice, shopifyVariantChoices, shopifyGraphqlErrorDetail, shopifyCustomerInfo, lookupCustomerTracking, SHOPIFY_IMPORT_START, shopifySyncEligible, shopifyExtraCostLine, normalizeBlowerChoice, beijingOrderDate, shopifyOrderMoney } from '../server/tencent-data-core.mjs';
import { overallDeadline } from '../workflow.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cargo-shopify-'));
  const store = new TencentDataStore(join(dir, 'db.sqlite'));
  t.after(() => { store.db.close(); rmSync(dir, { recursive: true, force: true }); });
  const business = store.upsertAccount({ email: 'demi@inflatable-zone.com', role: 'business' });
  const other = store.upsertAccount({ email: 'sherry@inflatable-zone.com', role: 'business' });
  const follower = store.upsertAccount({ email: 'follow@example.com', role: 'follower' });
  const supervisor = store.upsertAccount({ email: '505863160@qq.com', role: 'follower' });
  store.put('orders', { id: 'private-order', order_no: 'PRIVATE-1', business_name: 'Demi', business_id: business.id, current_step: 'production' });
  return { store, business, other, follower, supervisor };
}

const placeFields = {
  order_no: '#9053', product_name: '拱门', quantity: 2, business_name: 'Sherry',
  shipping_mode: 'domestic_express', blower: '气泵', customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567',
  abnormal_note: '请加急', image_urls: 'https://cdn.shopify.com/a.jpg'
};

test('partial refunds never use the gross total or retain a stale non-USD conversion', t => {
  const { store } = fixture(t);
  const source = { id: 'gid://shopify/Order/9031', displayFinancialStatus: 'PAID',
    currentTotalPriceSet: { shopMoney: { amount: '120.00', currencyCode: 'USD' } } };
  const order = store.put('orders', { order_no: '#9031', shopify_order_id: source.id, current_step: 'production' });
  const read = () => store.all('orders').find(row => row.id === order.id);
  const sync = () => store.syncShopifyOrderMoney(source, shopifyOrderMoney(source));
  assert.equal(sync(), true);
  assert.equal(read().order_total_usd, '120');
  store.put('orders', { ...read(), order_total_usd: '125' });
  source.currentTotalPriceSet.shopMoney.amount = '115';
  sync();
  assert.equal(read().order_total_usd, '125');
  source.displayFinancialStatus = 'PARTIALLY_REFUNDED';
  assert.deepEqual(shopifyOrderMoney(source), {});
  source.netPaymentSet = { shopMoney: { amount: '80', currencyCode: 'EUR' } };
  sync();
  assert.equal(read().order_total_usd, null);
  store.put('orders', { ...read(), order_total_usd: '86' });
  assert.equal(sync(), false);
  source.netPaymentSet.shopMoney.amount = '70';
  assert.equal(sync(), true);
  assert.equal(read().order_total_usd, null);
});

test('Shopify shipping, blower and customer text map onto existing order fields', () => {
  assert.equal(shopifyShippingChoice('Sea Freight'), 'domestic_sea');
  assert.equal(shopifyShippingChoice('DHL Express'), 'domestic_express');
  assert.equal(shopifyShippingChoice('Sea Express'), '');
  assert.equal(shopifyShippingChoice('Pickup'), '');
  assert.equal(shopifyBlowerChoice('Includes blower'), '包风机');
  for(const [key,value,expected] of [['Air blower','No','不包风机'],['Air pump','Yes','包气泵'],['风机／气泵','不包气泵','不包气泵']]){
    assert.equal(shopifyVariantChoices({},[{customAttributes:[{key,value}]}]).blower,expected);
  }
  assert.equal(shopifyBlowerChoice('Air Pump shipping'), '包气泵');
  assert.equal(shopifyBlowerChoice('blower and pump'), '');
  assert.equal(shopifyBlowerChoice('Air pump not included'),'不包气泵');
  assert.equal(shopifyVariantChoices({},[{name:'With blower',variantTitle:'Without blower'}]).blower,'');
  assert.equal(shopifyVariantChoices({},[{customAttributes:[{key:'Air Pump',value:'Unknown'}]}]).blower,'');
  assert.equal(shopifyBlowerChoice('Please blow up before use'), '');
  assert.equal(shopifyShippingChoice('Free Shipping'), '');
  assert.equal(shopifyShippingChoice('By express door to door'), 'domestic_express');
  assert.equal(normalizeBlowerChoice('风机'), '包风机');
  assert.equal(normalizeBlowerChoice('气泵'), '包气泵');
  assert.equal(normalizeBlowerChoice('不包风机'), '不包风机');
  assert.equal(normalizeBlowerChoice('包含'), '');
  assert.equal(shopifyCustomerInfo({ name: 'Ada', address: '1 Main St', email: 'ada@example.com', phone: '' }), 'Ada\n1 Main St\nada@example.com');
  assert.deepEqual(shopifyLineSummary([{ name: 'Arch', quantity: 2 }, { name: 'Arch', quantity: 1 }]), { product_name: 'Arch', quantity: 3 });
  assert.equal(overallDeadline({ order_date: '2026-11-21', current_step: 'sales_supplement' }), null);
  assert.equal(overallDeadline({ order_date: '2026-11-21', current_step: 'follower_create' }), null);
});

test('variant options fill 海运 and 包风机/包气泵, including the four live orders', () => {
  const sea = 'By sea door to door (production time 6 business days + shipping time 39 business days)';
  const choice = options => shopifyVariantChoices(
    { shippingLines: { nodes: [{ title: 'Free Shipping', code: 'Free Shipping' }] } },
    [{ name: 'Product', variantTitle: options.map(option => option.value).join(' / '), variant: { selectedOptions: options } }]
  );
  assert.deepEqual(choice([
    { name: 'Shipping', value: sea },
    { name: 'Air Blower', value: 'Without air blower' }
  ]), { shipping_mode: 'domestic_sea', blower: '不包风机' });
  assert.deepEqual(choice([
    { name: 'Shipping', value: sea },
    { name: 'Air Blower', value: 'With air blower' }
  ]), { shipping_mode: 'domestic_sea', blower: '包风机' });
  assert.deepEqual(choice([
    { name: 'Size', value: '20ft x 6ft x 8in (6mx1.8mx0.2m)' },
    { name: 'AIR PUMP', value: 'COME WITH NO AIR PUMP' },
    { name: 'Shipping', value: sea }
  ]), { shipping_mode: 'domestic_sea', blower: '不包气泵' });
  assert.deepEqual(choice([
    { name: 'Size', value: '7X4.5M /23X15FT' },
    { name: 'Air Blower', value: 'Without air blower' },
    { name: 'Shipping', value: sea }
  ]), { shipping_mode: 'domestic_sea', blower: '不包风机' });
  assert.deepEqual(choice([{ name: 'Shipping', value: 'By express door to door' }]), { shipping_mode: 'domestic_express', blower: '' });
  assert.deepEqual(choice([{ name: 'Shipping', value: 'Free Shipping' }, { name: 'Size', value: '3m' }]), { shipping_mode: '', blower: '' });
  assert.deepEqual(choice([{ name: 'Shipping', value: 'Sea Express' }]), { shipping_mode: '', blower: '' });
  assert.equal(shopifyVariantChoices(
    { shippingLines: { nodes: [{ title: 'Free Shipping', code: 'Free Shipping' }] } },
    [{ name: 'Please blow up before use', variantTitle: 'blow up', variant: { selectedOptions: [{ name: 'Note', value: 'blow up' }] } }]
  ).blower, '');
  const fromTitle = variantTitle => shopifyVariantChoices(
    { shippingLines: { nodes: [{ title: 'Free Shipping', code: 'Free Shipping' }] } },
    [{ name: `Product - ${variantTitle}`, variantTitle }]
  );
  assert.deepEqual(fromTitle(`${sea} / Without air blower`), { shipping_mode: 'domestic_sea', blower: '不包风机' });
  assert.deepEqual(fromTitle(`${sea} / With air blower`), { shipping_mode: 'domestic_sea', blower: '包风机' });
  assert.deepEqual(fromTitle(`${sea} / COME WITH NO AIR PUMP`), { shipping_mode: 'domestic_sea', blower: '不包气泵' });
  assert.deepEqual(shopifyVariantChoices(
    { shippingLines: { nodes: [{ title: 'Free Shipping', code: 'Free Shipping' }] } },
    [{ name: `${sea} / Without air blower`, variantTitle: '' }]
  ), { shipping_mode: 'domestic_sea', blower: '不包风机' });
  const source = readFileSync(new URL('../server/tencent-data-server.mjs', import.meta.url), 'utf8');
  assert.equal(source.includes('selectedOptions'), false);
  assert.equal(/variant\s*\{/.test(source), false);
  assert.match(source, /variantTitle/);
  assert.match(source, /shopifyGraphqlErrorDetail/);
  assert.equal(shopifyGraphqlErrorDetail([{
    message: 'Access denied for variant field.',
    path: ['orders', 'nodes', 'lineItems', 'nodes', 'variant'],
    extensions: { code: 'ACCESS_DENIED', requestId: 'secret-request' }
  }]), 'ACCESS_DENIED orders.nodes.lineItems.nodes.variant Access denied for variant field.');
  assert.equal(shopifyGraphqlErrorDetail([]), '');
});

test('the Shopify sync window includes November 1 from midnight UTC+8', () => {
  const source = readFileSync(new URL('../server/tencent-data-server.mjs', import.meta.url), 'utf8');
  assert.equal(SHOPIFY_IMPORT_START, '2026-10-31T16:00:00Z');
  assert.match(source, /shopifySyncEligible/);
  assert.match(source, /createdAt requiresShipping/);
  assert.equal(shopifySyncEligible({name:'#9050',requiresShipping:false}),false);
  assert.equal(shopifySyncEligible({name:'#9051',createdAt:SHOPIFY_IMPORT_START,requiresShipping:false}),false);
  assert.equal(shopifySyncEligible({name:'#9051',createdAt:SHOPIFY_IMPORT_START,requiresShipping:true}),true);
  for (const name of ['#9050', '#9051']) {
    const order = { name, createdAt: SHOPIFY_IMPORT_START, requiresShipping: true };
    assert.equal(shopifySyncEligible({ ...order, displayFinancialStatus: 'REFUNDED' }), false);
    assert.equal(shopifySyncEligible({ ...order, displayFinancialStatus: 'PARTIALLY_REFUNDED' }), true);
  }
  assert.match(source, /created_at:>='"\+SHOPIFY_IMPORT_START\+"'/);
  assert.equal(shopifySyncEligible({ name: '#9050', createdAt: '2026-11-20T15:55:03Z' }), true);
  assert.equal(shopifySyncEligible({ name: '9050', createdAt: '2026-11-20T15:55:03Z' }), true);
  assert.equal(shopifySyncEligible({ name: '#9049', createdAt: '2026-11-20T15:55:03Z' }), true);
  assert.equal(shopifySyncEligible({ name: '#9048', createdAt: '2026-10-31T15:59:59Z' }), false);
  assert.equal(shopifySyncEligible({ name: '#9048', createdAt: '2026-11-01T00:00:00+08:00' }), true);
});

test('the sync skips full refunds, archives existing Shopify orders, and keeps partial refunds and unrelated orders', async t => {
  const { store } = fixture(t);
  const source = readFileSync(new URL('../server/tencent-data-server.mjs', import.meta.url), 'utf8');
  const worker = source.slice(source.indexOf('const period ='), source.indexOf('function promoteUnclaimedShopifyOrders'))
    .replace('  void sync();', '');
  const base = 'gid://shopify/Order/';
  const fee = { name: 'Extra Cost for this obstacle course to ship by express', quantity: 1 };
  const current = { id: base + '9051', name: '#9051', requiresShipping: true, displayFinancialStatus: 'PARTIALLY_REFUNDED', createdAt: SHOPIFY_IMPORT_START,
    currentTotalPriceSet: { shopMoney:{amount:'130.00',currencyCode:'USD'} },
    netPaymentSet: { shopMoney:{amount:'670.00',currencyCode:'CNY'}, presentmentMoney:{amount:'100.00',currencyCode:'USD'} },
    lineItems: { nodes: [fee, { name: '产品 with no extra cost', quantity: 2 }], pageInfo: { hasNextPage: false } } };
  const feeOnly = { ...current, id:base+'9089', name:'#9089',
    lineItems:{nodes:[fee,{name:'Balance payment for 12 bubbles by sea shipping',quantity:1}],pageInfo:{hasNextPage:false}} };
  const freshFull = { id: base + '9052', name: '#9052', requiresShipping: true, displayFinancialStatus: 'REFUNDED', createdAt: SHOPIFY_IMPORT_START };
  const legacy = { id: base + '9040', displayFinancialStatus: 'REFUNDED' };
  const historical = { id: base + '9030', displayFinancialStatus: 'PAID',
    currentTotalPriceSet: { shopMoney:{amount:'815.45',currencyCode:'USD'} } };
  const unlinked = {id:base+'9044',name:'#9044',email:'Buyer@example.com',displayFinancialStatus:'REFUNDED'};
  const unlinkedPartial = {id:base+'9043',name:'#9043',email:unlinked.email,displayFinancialStatus:'PARTIALLY_REFUNDED',
    netPaymentSet:{shopMoney:{ amount:'335.00', currencyCode:'CNY' }}};
  const novemberOrder = { ...current, id:base+'9010', name:'#9010', email:'november@example.com',
    displayFinancialStatus:'PAID', createdAt:'2026-11-04T10:00:00Z' };
  const oldLocal = store.importShopifyOrder({ id: legacy.id, order_no: '#9040', product_name: '旧订单', quantity: 1 });
  store.put('orders', { ...oldLocal, current_step: 'production' });
  store.put('orders', { id: 'historical-without-amount', shopify_order_id: '9030', order_no: '#9030', current_step:'production' });
  store.put('orders', { id: 'manual-same-number', order_no: '#9052', current_step: 'production' });
  store.put('orders', {id:'unlinked-full',order_no:'#9044',current_step:'rendering',customer_info:'buyer@example.com'});
  store.put('orders', {id:'unlinked-partial',order_no:'#9043',current_step:'production',customer_info:'buyer@example.com'});
  store.put('orders', {id:'november-order',order_no:'#9010',current_step:'production',customer_info:'november@example.com'});
  // Historical duplicates can predate the normalized order number guard.
  const unrelated={id:'unrelated-contact',order_no:'9044',current_step:'production',customer_info:'other@example.com'};
  store.db.prepare("INSERT INTO records(table_name,record_id,data) VALUES ('orders',?,?)").run(unrelated.id,JSON.stringify(unrelated));
  store.tableCache.delete('orders');
  store.put('shopify_order_intake', { id: freshFull.id, order_no: '#9052' });
  const calls = [];
  let tick;
  runInNewContext(worker + "\nstartShopifySync(store,{SHOPIFY_ORDER_SHOP:'example.myshopify.com',SHOPIFY_ORDER_TOKEN:'test-only'});", {
    store, AbortSignal, SHOPIFY_IMPORT_START, shopifySyncEligible, shopifyLineSummary, shopifyVariantChoices, shopifyExtraCostLine, shopifyOrderMoney, beijingOrderDate,
    shopifyGraphqlErrorDetail, shopifyCustomerInfo, console: { log() {}, warn(...args) { throw Error(args.join(' ')); } },
    setInterval(callback, interval) { assert.equal(interval, 5 * 60 * 1000); tick = callback; return { unref() {} }; },
    async fetch(_url, request) {
      const { query, variables } = JSON.parse(request.body);
      calls.push({ query, variables });
      const dateSweep = variables.query?.startsWith('created_at:');
      const firstPage = dateSweep && !variables.after;
      const orderNodes=dateSweep?(firstPage?[novemberOrder]:[current,freshFull,feeOnly]):
        variables.query==='financial_status:refunded'?[unlinked,unlinkedPartial]:
        query.includes('ReconcileHistoricalOrderAmounts')?[unlinkedPartial]:[];
      const data = query.includes('ImportedOrderRefundStatus') ? { nodes: [legacy, historical, null] } : {
        orders: { nodes:orderNodes, pageInfo: { hasNextPage: firstPage, endCursor: firstPage ? 'next' : null } }
      };
      return { ok: true, json: async () => ({ data }) };
    }
  });
  await tick();
  const rows = () => store.all('orders');
  const byId = id => rows().find(row => row.id === id);
  const partial = rows().find(row => row.shopify_order_id === current.id);
  assert.equal(partial.current_step, 'sales_supplement');
  assert.equal(Boolean(partial.deleted_at), false);
  assert.equal(partial.quantity,2);
  assert.equal(partial.order_total_usd,'100');
  assert.equal(byId('historical-without-amount').order_total_usd,'815.45');
  assert.equal(byId('november-order').order_total_usd,'130');
  assert.equal(byId('november-order').shopify_order_id,novemberOrder.id);
  assert.equal(byId('november-order').current_step,'production');
  assert.equal(rows().filter(row=>row.order_no===novemberOrder.name).length,1);
  store.put('orders',{...partial,order_total_usd:'120'});
  current.netPaymentSet.presentmentMoney.amount='87.50';
  await tick();
  assert.equal(byId(partial.id).order_total_usd,'87.5');
  assert.equal(calls.filter(call => call.query.includes('ReconcileHistoricalOrderAmounts')).length,1);
  assert.deepEqual(partial.products.map(row=>row.product_name),['产品 with no extra cost']);
  assert.equal(rows().some(row=>row.shopify_order_id===feeOnly.id),false);
  assert.equal(rows().some(row => row.shopify_order_id === freshFull.id), false);
  assert.equal(Boolean(byId('manual-same-number').deleted_at), false);
  assert.ok(byId(oldLocal.id).deleted_at);
  assert.equal(byId(oldLocal.id).current_step, 'production');
  assert.ok(byId('unlinked-full').shopify_fully_refunded_at);
  assert.equal(byId('unlinked-full').shopify_order_id,unlinked.id);
  assert.equal(byId('unlinked-partial').deleted_at,undefined);
  assert.equal(byId('unlinked-partial').shopify_order_id,unlinkedPartial.id);
  assert.equal(byId('unlinked-partial').order_total_usd,'50');
  assert.equal(byId('unrelated-contact').deleted_at,undefined);
  assert.equal(store.shopifyOrderNeedsRefresh(unlinked.name,unlinked.id,true),false);
  assert.ok(store.all('shopify_order_intake').find(row => row.id === freshFull.id).submitted_at);
  assert.equal(store.shopifyOrderNeedsRefresh('#9052', freshFull.id, true), false);
  assert.deepEqual(calls.find(call => call.query.includes('ImportedOrderRefundStatus')).variables.ids, [legacy.id, historical.id]);

  store.setMeta('shopify-order-legacy-money-day','2000-01-01');
  await tick();
  assert.equal(calls.filter(call => call.query.includes('ReconcileHistoricalOrderAmounts')).length,2);

  current.displayFinancialStatus = 'REFUNDED';
  current.requiresShipping = false;
  await tick();
  const removedAt = byId(partial.id).deleted_at;
  assert.ok(removedAt);
  assert.equal(byId(partial.id).shopify_fully_refunded_at, removedAt);
  await tick();
  assert.equal(byId(partial.id).deleted_at, removedAt);
  store.remove('orders', [partial.id]);
  assert.equal(store.importShopifyOrder({ id: current.id, order_no: current.name, displayFinancialStatus: 'PAID' }), null);
});

test('existing unclaimed Shopify fee orders go to the recycle bin without changing placed orders', t => {
  const {store}=fixture(t);
  const fee={product_name:'Extra Cost for this obstacle course to ship by express',quantity:1};
  const saved={id:'extra',order_no:'#9089',shopify_order_id:'gid://shopify/Order/9089',current_step:'sales_supplement',products:[fee]};
  const balance={id:'balance',order_no:'#9024',shopify_order_id:'gid://shopify/Order/9024',current_step:'sales_supplement',
    product_name:'Balance payment for 12 bubbles by sea shipping'};
  const designFee='Design fee for 2 pcs inflatable obstacle course mock up';
  const expressCharge='Extra charge for express cost of the zorb ball order';
  store.put('orders',saved);
  store.put('orders',balance);
  store.put('orders',{...balance,id:'design-fee',order_no:'#9093',shopify_order_id:'gid://shopify/Order/9093',
    products:[{product_name:designFee,quantity:1}]});
  store.put('orders',{...balance,id:'express-charge',order_no:'#9094',shopify_order_id:'gid://shopify/Order/9094',product_name:expressCharge});
  store.put('orders',{...saved,id:'placed',order_no:'#9090',shopify_order_id:'gid://shopify/Order/9090',current_step:'production'});
  store.put('orders',{...saved,id:'mixed',order_no:'#9091',shopify_order_id:'gid://shopify/Order/9091',products:[fee,{product_name:'Inflatable Arch',quantity:1}]});
  store.put('shopify_order_intake',{id:saved.shopify_order_id,order_no:saved.order_no,product_name:fee.product_name});
  assert.equal(store.archiveUnclaimedShopifyExtraCosts(),4);
  const rows=Object.fromEntries(store.all('orders').map(row=>[row.id,row]));
  assert.ok(rows.extra.deleted_at);
  assert.ok(rows.balance.deleted_at);
  assert.ok(rows['design-fee'].deleted_at);
  assert.ok(rows['express-charge'].deleted_at);
  assert.equal(rows.placed.deleted_at,undefined);
  assert.equal(rows.mixed.deleted_at,undefined);
  assert.ok(store.all('shopify_order_intake')[0].submitted_at);
  assert.equal(store.archiveUnclaimedShopifyExtraCosts(),0);
  assert.equal(store.importShopifyOrder({...saved,id:'gid://shopify/Order/9092',order_no:'#9092'}),null);
  for (const name of [designFee,expressCharge,'Cost for 2 logos','Different price for a bigger size inflatable water slide',
    'Balance Payment for 36ftx36ft inflatable green house tent with air blower by sea','补运费']) {
    assert.equal(shopifyExtraCostLine(name),true,name);
  }
  for (const name of ['Inflatable bounce house with logo','Balance beam gymnastics mat','Custom logo inflatable arch',
    'Inflatable obstacle course with custom design','Express zorb ball']) {
    assert.equal(shopifyExtraCostLine(name),false,name);
  }
});

test('order 9050 imports once into 待业务员认领下单 and an existing later-stage order is left alone', t => {
  const { store } = fixture(t);
  store.put('orders', { id: 'kept-9054', order_no: '#9054', current_step: 'shipping_selection', product_name: 'Keep me' });
  const created = store.importShopifyOrder({
    id: 'gid://shopify/Order/9050', order_no: '#9050', order_date: '2026-11-20', product_name: 'Arch 9050', quantity: 1,
    image_urls: ['https://cdn.shopify.com/9050.jpg'], customer_info: 'Ada', shipping_mode: 'domestic_sea', blower: '风机'
  });
  assert.equal(created.current_step, 'sales_supplement');
  assert.equal(created.order_no, '#9050');
  assert.equal(created.shopify_order_id, 'gid://shopify/Order/9050');
  assert.equal(Boolean(created.shopify_source_refreshed_at), true);
  assert.equal(store.all('orders').filter(row => row.order_no === '#9050').length, 1);
  assert.equal(store.shopifyOrderNeedsRefresh('#9050', created.shopify_order_id), false);
  assert.equal(store.importShopifyOrder({ id: created.shopify_order_id, order_no: '9050', product_name: 'Again', quantity: 8 }), null);
  assert.equal(store.all('orders').find(row => row.id === created.id).product_name, 'Arch 9050');
  assert.equal(store.importShopifyOrder({ id: 'gid://shopify/Order/9054', order_no: '#9054', product_name: 'Rewrite', quantity: 2 }), null);
  assert.equal(store.all('orders').find(row => row.id === 'kept-9054').current_step, 'shipping_selection');
  assert.equal(store.all('orders').find(row => row.id === 'kept-9054').product_name, 'Keep me');
});

test('every in-window order missing from Cargo Pulse becomes 待业务员认领下单, including intake rows and new orders', t => {
  const { store, business, other, follower } = fixture(t);
  const intake = (id, order_no, extra = {}) => store.put('shopify_order_intake', {
    id, order_no, order_date: '2026-11-21', size: '', image_urls: ['https://cdn.shopify.com/' + order_no + '.jpg', 'http://insecure.example/x.jpg'],
    customer_info: 'Old address only', shipping_mode: 'domestic_sea', requirements: 'old note', blower: '包含', ...extra
  });
  intake('gid://shopify/Order/9051', '#9051');
  intake('gid://shopify/Order/9052', '#9052');
  assert.equal(store.shopifyOrderNeedsRefresh('#9053', 'gid://shopify/Order/9053'), true);

  const promoted = store.promoteOpenShopifyIntake();
  assert.deepEqual(promoted.converted.map(row => row.order_no).sort(), ['#9051', '#9052']);
  for (const number of ['#9051', '#9052']) {
    const order = store.all('orders').find(row => row.order_no === number);
    assert.equal(order.current_step, 'sales_supplement');
    assert.equal(order.shopify_shared, undefined);
    assert.equal(order.shopify_source_refreshed_at, undefined);
    assert.equal(order.blower, '');
    assert.equal(store.canReadOrder(other.id, order), true);
    assert.equal(store.canReadOrder(follower.id, order), true);
  }
  assert.deepEqual(store.promoteOpenShopifyIntake().converted, []);

  const third = store.importShopifyOrder({
    id: 'gid://shopify/Order/9053', order_no: '#9053', order_date: '2026-11-22', product_name: 'Castle', quantity: 4,
    size: '', image_urls: ['https://cdn.shopify.com/castle.jpg'], customer_info: 'Bea\n2 Road\nbea@example.com\n+86 1',
    abnormal_note: 'note', requirements: 'note', blower: '风机', shipping_mode: 'domestic_express', country: 'United States'
  });
  assert.equal(store.all('orders').filter(row => row.order_no === '#9053').length, 1);
  assert.equal(third.current_step, 'sales_supplement');
  assert.equal(third.destination_country, '美国');
  assert.equal(third.quantity, 4);
  assert.equal(store.shopifyOrderNeedsRefresh('#9053', third.shopify_order_id), false);
  assert.equal(store.importShopifyOrder({ id: third.shopify_order_id, order_no: '#9053', product_name: 'Other' }), null);
  assert.equal(store.all('orders').find(row => row.id === third.id).product_name, 'Castle');

  const refreshed = store.importShopifyOrder({
    id: 'gid://shopify/Order/9051', order_no: '#9051', product_name: 'Arch', quantity: 1, size: '3 x 2 m',
    customer_info: 'Ada\n1 Main\nada@example.com\n+1', abnormal_note: 'fresh', requirements: 'fresh',
    blower: '气泵', shipping_mode: 'domestic_express', image_urls: ['https://cdn.shopify.com/fresh.jpg']
  });
  assert.equal(store.all('orders').filter(row => row.shopify_order_id === 'gid://shopify/Order/9051').length, 1);
  assert.equal(refreshed.product_name, 'Arch');
  assert.equal(refreshed.size, '3 x 2 m');
  assert.equal(refreshed.customer_info.includes('ada@example.com'), true);
  assert.equal(refreshed.blower, '包气泵');
  assert.equal(Boolean(refreshed.shopify_source_refreshed_at), true);
  assert.equal(store.canReadOrder(other.id, store.all('orders').find(row => row.id === 'private-order')), false);
  assert.equal(lookupCustomerTracking(store, 'ada@example.com').found, false);
});

test('claimed but unsubmitted intake #9052 becomes 待业务员认领下单 and the first live refresh fills empty Shopify fields', t => {
  const { store, business } = fixture(t);
  store.put('orders', { id: 'earlier-9054', order_no: '#9054', current_step: 'shipping_selection', business_name: 'Demi', business_id: business.id, product_name: 'Keep me' });
  store.put('shopify_order_intake', {
    id: 'gid://shopify/Order/19025782341880', order_no: '#9052', order_date: '2026-11-22',
    claimed_by: business.id, submitted_at: '', promoted_order_id: '', product_name: '', quantity: null, image_urls: [], customer_info: 'Addr'
  });
  store.put('shopify_order_intake', { id: 'gid://shopify/Order/claimed-9054', order_no: '#9054', order_date: '2026-11-01', claimed_by: business.id });
  assert.equal(store.shopifyOrderNeedsRefresh('#9052', 'gid://shopify/Order/19025782341880'), true);
  const promoted = store.promoteOpenShopifyIntake();
  assert.deepEqual(promoted.converted.map(row => row.order_no), ['#9052']);
  assert.deepEqual(promoted.already_present.map(row => row.order_no), ['#9054']);
  const order = store.all('orders').find(row => row.order_no === '#9052');
  assert.equal(order.current_step, 'sales_supplement');
  assert.equal(order.product_name, '');
  assert.equal(order.quantity, null);
  assert.equal(order.shopify_order_id, 'gid://shopify/Order/19025782341880');
  assert.equal(order.shopify_source_refreshed_at, undefined);
  const intake = store.all('shopify_order_intake').find(row => row.id === 'gid://shopify/Order/19025782341880');
  assert.equal(Boolean(intake.submitted_at), true);
  assert.equal(intake.promoted_order_id, order.id);
  assert.equal(intake.claimed_by, business.id);
  const earlier = store.all('orders').find(row => row.id === 'earlier-9054');
  assert.equal(earlier.current_step, 'shipping_selection');
  assert.equal(earlier.product_name, 'Keep me');
  assert.equal(store.all('orders').filter(row => row.order_no === '#9054').length, 1);
  const refreshed = store.importShopifyOrder({
    id: 'gid://shopify/Order/19025782341880', order_no: '#9052', product_name: 'Inflatable arch', quantity: 3,
    image_urls: ['https://cdn.shopify.com/9052.jpg']
  });
  assert.equal(refreshed.id, order.id);
  assert.equal(refreshed.current_step, 'sales_supplement');
  assert.equal(refreshed.product_name, 'Inflatable arch');
  assert.equal(refreshed.quantity, 3);
  assert.equal(store.all('orders').filter(row => row.order_no === '#9052').length, 1);
  assert.equal(store.shopifyOrderNeedsRefresh('#9052', order.shopify_order_id), false);
  assert.equal(store.importShopifyOrder({ id: order.shopify_order_id, order_no: '#9052', product_name: 'Again', quantity: 9 }), null);
  assert.equal(store.all('orders').find(row => row.id === order.id).quantity, 3);
});

test('a later sync fills shipping and blower on open sales_supplement orders without duplicating or touching later stages', t => {
  const { store } = fixture(t);
  const created = store.importShopifyOrder({
    id: 'gid://shopify/Order/9050', order_no: '#9050', order_date: '2026-11-20', product_name: 'Arch 9050', quantity: 1
  });
  const stored = store.all('orders').find(row => row.id === created.id);
  delete stored.shopify_variant_mapped_at;
  stored.shipping_mode = null;
  stored.blower = '';
  store.put('orders', stored);
  assert.equal(store.shopifyOrderNeedsRefresh('#9050', created.shopify_order_id), true);
  const refreshed = store.importShopifyOrder({
    id: created.shopify_order_id, order_no: '#9050', order_date: '2020-01-01', product_name: 'Changed', quantity: 9,
    shipping_mode: 'domestic_sea', blower: '不包风机'
  });
  assert.equal(refreshed.id, created.id);
  assert.equal(refreshed.current_step, 'sales_supplement');
  assert.equal(refreshed.product_name, 'Arch 9050');
  assert.equal(refreshed.quantity, 1);
  assert.equal(refreshed.order_date, '2026-11-20');
  assert.equal(refreshed.shipping_mode, 'domestic_sea');
  assert.equal(refreshed.blower, '不包风机');
  assert.equal(store.all('orders').filter(row => row.order_no === '#9050').length, 1);
  assert.equal(store.shopifyOrderNeedsRefresh('#9050', created.shopify_order_id), false);
  assert.equal(store.importShopifyOrder({ id: created.shopify_order_id, order_no: '#9050', product_name: 'Again', shipping_mode: 'domestic_express', blower: '包气泵' }), null);
  assert.equal(store.all('orders').find(row => row.id === created.id).shipping_mode, 'domestic_sea');
  const later = store.importShopifyOrder({ id: 'gid://shopify/Order/9060', order_no: '#9060', order_date: '2026-11-22', product_name: 'Later', quantity: 1 });
  const placed = store.all('orders').find(row => row.id === later.id);
  delete placed.shopify_variant_mapped_at;
  placed.current_step = 'follower_create';
  placed.shipping_mode = null;
  placed.blower = '';
  store.put('orders', placed);
  assert.equal(store.shopifyOrderNeedsRefresh('#9060', later.shopify_order_id), false);
  assert.equal(store.importShopifyOrder({ id: later.shopify_order_id, order_no: '#9060', product_name: 'Nope', shipping_mode: 'domestic_sea', blower: '包风机' }), null);
  const untouched = store.all('orders').find(row => row.id === later.id);
  assert.equal(untouched.current_step, 'follower_create');
  assert.equal(untouched.product_name, 'Later');
  assert.equal(untouched.order_date, '2026-11-22');
  assert.equal(untouched.shipping_mode, null);
  assert.equal(untouched.blower, '');
});

test('salesperson 下单 then merchandiser 创建订单 follows the normal order path', t => {
  const { store, business, other, follower, supervisor } = fixture(t);
  const imported = store.importShopifyOrder({
    id: 'gid://shopify/Order/9053', order_no: '#9053', order_date: '2026-11-22', product_name: 'Arch', quantity: 2,
    image_urls: ['https://cdn.shopify.com/a.jpg'], customer_info: 'Ada', shipping_mode: 'domestic_express', blower: '气泵'
  });
  assert.throws(() => store.shopifyHandoff(follower.id, { action: 'place', workmanship:'车缝', order_total_usd:'100', id: imported.id, ...placeFields }), error => error.status === 403);
  assert.throws(() => store.shopifyHandoff(business.id, { action: 'place', workmanship:'车缝', order_total_usd:'100', id: imported.id, ...placeFields, abnormal_note: '' }), error => error.status === 400);
  assert.equal(store.all('orders').find(row => row.id === imported.id).current_step, 'sales_supplement');
  store.shopifyHandoff(business.id, { action: 'place', workmanship:'车缝', order_total_usd:'100', id: imported.id, ...placeFields });
  const placed = store.all('orders').find(row => row.id === imported.id);
  assert.equal(placed.current_step, 'follower_create');
  assert.equal(placed.business_id, other.id);
  assert.equal(placed.requirements, '请加急');
  assert.equal(placed.blower, '包气泵');
  assert.equal(placed.order_date, '2026-11-22');
  assert.equal(store.canReadOrder(other.id, placed), true);
  assert.equal(store.canReadOrder(business.id, placed), false);
  assert.equal(store.canReadOrder(follower.id, placed), true);
  assert.throws(() => store.shopifyHandoff(other.id, { action: 'create', id: imported.id }), error => error.status === 403);
  store.put('partners', { id: 'factory-a', kind: 'factory', name: 'Factory A', active: true });
  store.shopifyHandoff(supervisor.id, { action: 'assign_factory', id: imported.id, factory_name: 'Factory A' });
  const beforeCreate = Date.now();
  const created = store.shopifyHandoff(follower.id, {
    action: 'create', id: imported.id, order_no: '#9053', order_date: '2020-01-01', product_name: 'Arch',
    size: '3 x 2 m', quantity: 2, customer_info: placeFields.customer_info, business_name: 'Sherry',
    destination_country: '美国', inventory_mode: 'production', needs_rendering: false, shipping_mode: 'domestic_express',
    blower: '气泵', requirements: '请加急', factory_name: 'Factory A', factory_names: ['Factory A'],
    current_step: 'production', step_started_at: '2020-01-01T00:00:00.000Z', step_deadline: '2020-01-11T00:00:00.000Z'
  });
  const order = store.all('orders').find(row => row.id === created.id);
  assert.equal(order.current_step, 'business_placed');
  assert.equal(order.order_date, beijingOrderDate());
  assert.notEqual(order.order_date, '2020-01-01');
  const started = Date.parse(order.step_started_at);
  assert.ok(started >= beforeCreate && started <= Date.now());
  assert.equal(order.step_deadline, null);
  assert.equal(store.all('order_events').find(row => row.order_id === order.id && row.step_key === 'business_placed' && !row.completed_at).started_at, order.step_started_at);
  assert.equal(order.business_id, other.id);
  assert.equal(order.factory_name, 'Factory A');
  assert.equal(order.shopify_order_id, 'gid://shopify/Order/9053');
  assert.equal(store.all('order_events').some(row => row.order_id === order.id && row.step_key === 'business_placed' && !row.completed_at), true);
  assert.equal(store.all('order_factories').filter(row => row.order_id === order.id).length, 1);
  assert.equal(store.canReadOrder(business.id, order), false);
  assert.equal(store.importShopifyOrder({ id: order.shopify_order_id, order_no: '#9053', product_name: 'Duplicate' }), null);
  assert.equal(store.all('orders').find(row => row.id === order.id).product_name, 'Arch');
  assert.equal(lookupCustomerTracking(store, 'ada@example.com').found, true);
  assert.throws(() => store.shopifyHandoff(supervisor.id, { action: 'create', id: imported.id, current_step: 'production' }), error => error.status === 409);
  const hidden = store.importShopifyOrder({ id: 'gid://shopify/Order/deleted', order_no: '#9099', product_name: 'Hide' });
  store.put('orders', { ...hidden, deleted_at: '2026-11-22T00:00:00.000Z' });
  const deleted = store.all('orders').find(row => row.id === hidden.id);
  assert.equal(store.canReadOrder(other.id, deleted), false);
  assert.equal(store.canReadOrder(supervisor.id, deleted), true);
  store.setUserActive(other.id, false);
  assert.equal(store.visibleRows('orders', other.id).length, 0);
});

test('salesperson can add a product image without pasting a URL, and old blower words still submit', t => {
  const { store, business, follower } = fixture(t);
  const order = store.importShopifyOrder({ id: 'gid://shopify/Order/img', order_no: '#9088', product_name: 'Photo', quantity: 1, image_urls: [] });
  const path = order.id + '/product-image-photo.jpg';
  assert.equal(store.canUploadShopifyProductImage(business.id, path), true);
  assert.equal(store.canUploadShopifyProductImage(business.id, order.id + '/delivery-proof-photo.jpg'), false);
  assert.equal(store.canUploadShopifyProductImage(follower.id, path), false);
  const url = new URL('http://local/rest/v1/order_images');
  store.mutate('order_images', 'POST', url, { order_id: order.id, object_path: path, file_name: '产品图片' }, business.id);
  assert.throws(() => store.mutate('order_images', 'POST', url, { order_id: order.id, object_path: order.id + '/delivery-proof-photo.jpg', file_name: '签收证明' }, business.id), error => error.status === 403);
  const placed = store.shopifyHandoff(business.id, { action: 'place', workmanship:'车缝', order_total_usd:'100', id: order.id, order_no: '#9088', product_name: '照片', quantity: 1, business_name: 'Demi', shipping_mode: 'other', blower: '不包气泵', customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567', abnormal_note: '备注' });
  assert.equal(store.all('orders').find(row => row.id === placed.id).blower, '不包气泵');
  const legacy = store.importShopifyOrder({ id: 'gid://shopify/Order/old', order_no: '#9089', product_name: 'Old', quantity: 1, image_urls: ['https://cdn.shopify.com/old.jpg'], blower: '风机' });
  assert.equal(legacy.blower, '包风机');
  store.shopifyHandoff(business.id, { action: 'place', workmanship:'车缝', order_total_usd:'100', id: legacy.id, order_no: '#9089', product_name: '旧品', quantity: 1, business_name: 'Demi', shipping_mode: 'domestic_sea', blower: '气泵', customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567', abnormal_note: '备注', image_urls: 'https://cdn.shopify.com/old.jpg' });
  assert.equal(store.all('orders').find(row => row.id === legacy.id).blower, '包气泵');
});

test('the pending salesperson order opens the place form directly and shows images instead of URL text', () => {
  const app = readFileSync(new URL('../app-v2.js', import.meta.url), 'utf8');
  assert.match(app, /if\(o&&!o\.deleted_at&&o\.current_step==='sales_supplement'&&profile\?\.role==='business'&&!isSupervisor\(\)\)\{openShopifyPlace\(o\);return\}/);
  assert.match(app, /包风机/);
  assert.match(app, /不包气泵/);
  assert.match(app, /type="file" accept="image\/\*"/);
  assert.equal(app.includes('name="image_urls"'), false);
});

test('ordinary orders cannot be made visible by posing as a Shopify handoff', t => {
  const { store, business, other, follower } = fixture(t);
  const url = path => new URL('http://local/rest/v1/orders' + path);
  assert.throws(() => store.mutate('orders', 'POST', url(''), {
    order_no: 'MANUAL-1', business_name: 'Demi', current_step: 'sales_supplement', shopify_order_id: 'gid://shopify/Order/manual'
  }, follower.id), error => error.status === 403);
  const created = store.mutate('orders', 'POST', url(''), {
    blower: '不包风机', order_no: 'MANUAL-1', order_date: '2026-11-22', product_name: 'Manual', quantity: 1,
    business_name: 'Demi', shopify_shared: true, shopify_order_id: 'gid://shopify/Order/manual', current_step: 'production',
    customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567'
  }, follower.id)[0];
  assert.equal(created.shopify_shared, undefined);
  assert.equal(created.order_date, '2026-11-22');
  assert.equal(created.shopify_order_id, undefined);
  assert.equal(store.canReadOrder(other.id, created), false);
  assert.equal(store.canReadOrder(business.id, created), true);
  assert.throws(() => store.mutate('orders', 'PATCH', url('?id=eq.' + created.id), { current_step: 'sales_supplement', shopify_order_id: 'gid://shopify/Order/manual' }, follower.id), error => error.status === 403);
  const waiting = store.importShopifyOrder({ id: 'gid://shopify/Order/77', order_no: '#9077', product_name: 'Wait', quantity: 1 });
  assert.throws(() => store.mutate('orders', 'PATCH', url('?id=eq.' + waiting.id), { product_name: 'Edited' }, follower.id), error => error.status === 403);
  assert.equal(store.all('orders').find(row => row.id === waiting.id).product_name, 'Wait');
});

test('Shopify product lines require complete Chinese product details and retain independent image edits', t => {
  const {store,business}=fixture(t);
  const first='https://cdn.shopify.com/first.jpg',second='https://cdn.shopify.com/second.jpg';
  const imported=store.importShopifyOrder({id:'gid://shopify/Order/9999',order_no:'#9999',products:[
    {product_name:'城堡',quantity:2,image_urls:[first]}, {product_name:'拱门',blower:'包气泵',image_urls:[second]}
  ]});
  assert.deepEqual(imported.products.map(row=>row.image_urls),[[first],[second]]);
  const place=products=>store.shopifyHandoff(business.id,{action: 'place', order_total_usd:'100',id:imported.id,business_name:'Demi',products});
  assert.throws(()=>place(imported.products),/第 1 行的风机／气泵/);
  const filled={workmanship:'待工厂确认',product_name:'城堡',quantity:2,size:'3 米',requirements:'红色',blower:'包风机',image_urls:[]};
  for (const key of ['size','quantity','requirements','blower','workmanship']) {
    assert.throws(()=>place([filled,{...filled,[key]:''}]),/第 2 行/);
  }
  assert.throws(()=>place([filled,{...filled,product_name:'Inflatable Arch'}]),/产品名称须含中文/);
  assert.throws(()=>place([filled,{...filled,workmanship:'其他'}]),/做工无效/);
  place([filled,{...filled,product_name:'拱门 Inflatable Arch',workmanship:'车缝+高温',quantity:1,blower:imported.products[1].blower,image_urls:[second]}]);
  let order=store.all('orders').find(row=>row.id===imported.id);
  assert.equal(order.products[1].quantity,1);
  assert.equal(order.products[1].product_name,'拱门 Inflatable Arch');
  assert.deepEqual(order.shopify_image_urls,[second]);
  store.updateSalespersonSupplement(business.id,{id:order.id,business_name:'Demi',products:[
    {...order.products[0],image_urls:[first]}, {...order.products[1],blower:'不包气泵',image_urls:[]}
  ]});
  order=store.all('orders').find(row=>row.id===imported.id);
  assert.deepEqual(order.products.map(row=>row.image_urls),[[first],[]]);
  assert.deepEqual(order.products.map(row=>row.blower),['包风机','不包气泵']);
  assert.deepEqual(order.products.map(row=>row.workmanship),['待工厂确认','车缝+高温']);
});
