import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TencentDataStore, isPurelyNumericOrderNumber, CUSTOM_ORDER_NUMBER_RULE, beijingOrderDate, shippingFinancialFields } from '../server/tencent-data-core.mjs';

test('赔偿单保留物流记录，发货免成本，财务与利润分析均不计入', t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-21T08:00:00Z')});
  const {store,supervisor,follower}=fixture(t);
  const finance=store.upsertAccount({email:'finance-exclusion@example.com',role:'finance'});
  const base={order_date:'2026-12-08',current_step:'delivery',shipping_mode:'domestic_express',freight_cost:'20',order_total_usd:'100',product_name:'赔偿单'};
  const order=store.put('orders',{...base,id:'comp',order_no:'#6958 赔偿单'});
  store.put('orders',{...base,id:'original',order_no:'#6958'});
  store.db.prepare('INSERT INTO finance_order_costs VALUES (?,?,?)').run(order.id,'50',null);
  const ids=rows=>rows.map(row=>row.id);
  assert.deepEqual(ids(store.financeOrders(finance.id,{action:'list',query:'6958'}).orders),['original']);
  assert.throws(()=>store.financeOrders(finance.id,{action:'save',id:order.id,product_cost:'1'}),{status:404});
  assert.deepEqual(ids(store.orderFinancials(supervisor.id,{action:'profit_analysis'}).orders),['original']);
  assert.deepEqual(store.orderFinancials(supervisor.id,{action:'profits',ids:[order.id]}).rates,{});
  assert.equal(store.orderFinancials(supervisor.id,{action:'profit',id:order.id}).profit_rate,null);
  assert.ok(ids(store.visibleRows('orders',follower.id)).includes(order.id));
  assert.equal(store.visibleOrderMoney(order,follower.id).freight_cost,undefined);
  for(const action of ['freight','save_freight','fill_freight','shipping_form']){
    assert.throws(()=>store.orderFinancials(follower.id,{action,id:order.id,freight_cost:'0'}),{status:400});
  }
  for(const order_no of ['#6958赔偿单','#6958 赔偿单','#6958 赔偿\n单']){
    assert.deepEqual(shippingFinancialFields({order_no},null,['2026-12-20']),{});
    assert.deepEqual(shippingFinancialFields({order_no},{freight_cost:'11'},['2026-12-20','2026-12-21']),{});
  }
  assert.throws(()=>shippingFinancialFields(base,null,['2026-12-20']),{status:400});
  assert.equal(store.all('orders').find(row=>row.id===order.id).freight_cost,'20');
  assert.equal(store.db.prepare('SELECT product_cost FROM finance_order_costs WHERE order_id=?').get(order.id).product_cost,'50');
});

test('财务按北京时间满七天可见，工厂单号可搜索，先按日期再按创建时间升序', t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-18T15:59:59Z')});
  const {store}=fixture(t);
  const finance=store.upsertAccount({email:'finance-age@example.com',role:'finance'});
  const put=(order_no,order_date,created_at)=>store.put('orders',{order_no,order_date,created_at,freight_cost:'10',current_step:'production'});
  const recent=put('Newest','2026-12-12','2026-12-12T01:00:00Z');
  const eligible=put('Later','2026-12-11','2026-12-11T09:00:00Z');
  put('Earlier','2026-12-11','2026-12-11T02:00:00Z');
  put('Oldest','2026-11-30','2026-11-30T01:00:00Z');
  const list=(filters={})=>store.financeOrders(finance.id,{action:'list',cost_status:'unfilled',...filters}).orders;
  assert.deepEqual(list().map(row=>row.order_no),['Oldest','Earlier','Later']);
  assert.equal(list()[0].factory_order_no,null);
  assert.equal(list({query:eligible.factory_order_no.toLowerCase()})[0].id,eligible.id);
  assert.deepEqual(list({query:recent.factory_order_no,cost_status:''}),[]);
  assert.throws(()=>store.financeOrders(finance.id,{action:'save',id:recent.id,product_cost:'1'}),{status:404});
  store.financeOrders(finance.id,{action:'save',id:eligible.id,product_cost:'0'});
  assert.deepEqual(list({cost_status:'filled'}).map(row=>row.id),[eligible.id]);
  t.mock.timers.tick(1000);
  assert.deepEqual(list().map(row=>row.order_no),['Oldest','Earlier','Newest']);
});

test('未填运费不进入财务和利润分析，跟单补填零元或正数后可见',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-21T08:00:00Z')});
  const {store,follower,supervisor}=fixture(t);
  const finance=store.upsertAccount({email:'freight-filter@example.com',role:'finance'});
  const order=store.put('orders',{order_no:'FREIGHT-1',order_date:'2026-12-01',current_step:'delivery',
    shipping_mode:'domestic_express',factory_name:'测试工厂',order_total_usd:'100',blower:'不包风机'});
  const id=order.id;
  const financeList=()=>store.financeOrders(finance.id,{action:'list',query:'FREIGHT-1'}).orders;
  const profitList=()=>store.orderFinancials(supervisor.id,{action:'profit_analysis'}).orders;
  const save=()=>store.financeOrders(finance.id,{action:'save',id,product_cost:'25'});
  for(const freight_cost of [undefined,null,'','   ']){
    store.put('orders',{...order,freight_cost});
    assert.deepEqual(financeList(),[]);
    assert.deepEqual(profitList(),[]);
    assert.throws(save,{status:404});
    assert.ok(store.homeCoreSnapshot(supervisor.id).orders.some(row=>row.id===id));
  }
  for(const freight_cost of ['0','20.5']){
    store.orderFinancials(follower.id,{action:'save_freight',id,freight_cost});
    assert.equal(financeList()[0].freight_cost,freight_cost);
    assert.equal(profitList()[0].freight_cost,freight_cost);
  }
  save();
  store.put('orders',{...order,freight_cost:null});
  assert.deepEqual(financeList(),[]);
  assert.deepEqual(profitList(),[]);
  store.put('orders',{...order,freight_cost:0});
  assert.equal(profitList()[0].total_cost,'25');
});

test('另配风机按赔偿单处理，保留原销售单、混合产品和正常风机销售',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-21T08:00:00Z')});
  const {store,supervisor,follower}=fixture(t);
  const finance=store.upsertAccount({email:'blower-cost@example.com',role:'finance'});
  const base={order_date:'2026-12-08',current_step:'delivery',shipping_mode:'domestic_express',freight_cost:'30',order_total_usd:'100'};
  const label='给7583的雪花球配两个风机';
  const title=label+' / 1100W风机';
  const exempt=[
    {order_no:'### '+label,product_name:'1100W风机'},
    {order_no:'###',product_name:title},
    {order_no:'### '+title},
    {order_no:'配件-2',products:[{product_name:'为 #7583 另配 2 台风机'},{product_name:'1100w 风机'}]}
  ];
  const normal=[
    {order_no:'#7583',product_name:'雪花球',blower:'包风机',requirements:title},
    {order_no:'SALE-1',product_name:'1100W风机'},
    {order_no:'SALE-2',products:[{product_name:'雪花球'},{product_name:'1100W风机'}]},
    {order_no:'SALE-3',products:[{product_name:'滑梯'},{product_name:label}]}
  ];
  for(const row of [...normal,...exempt]) {
    const order=store.put('orders',{...base,...row});
    const id=order.id;
    store.db.prepare('INSERT INTO finance_order_costs VALUES (?,?,?)').run(id,'50',null);
    const skip=exempt.includes(row);
    assert.equal(store.visibleOrderMoney(order,follower.id).cost_exempt===true,skip);
    assert.equal(store.visibleOrderMoney(order,supervisor.id).cost_exempt===true,skip);
    assert.equal(store.orderProfitRate(order,'50')===null,skip);
    if(skip){
      assert.equal(store.orderFinancials(supervisor.id,{action:'profit',id}).profit_rate,null);
      assert.deepEqual(shippingFinancialFields(order,null,['2026-12-20','2026-12-21']),{});
      assert.throws(()=>store.financeOrders(finance.id,{action:'save',id,product_cost:'1'}),{status:404});
      assert.throws(()=>store.orderFinancials(follower.id,{action:'save_freight',id,freight_cost:'1'}),{status:400});
    }
  }
  const names=rows=>rows.map(row=>row.order_no).sort();
  assert.deepEqual(names(store.financeOrders(finance.id,{action:'list'}).orders),names(normal));
  assert.deepEqual(names(store.profitAnalysisOrders()),names(normal));
});

test('利润率按扣费前销售额计算，历史订单详情与利润分析一致',t=>{
  const {store,supervisor}=fixture(t);
  const order=store.put('orders',{order_no:'MARGIN-1',order_date:'2026-12-01',current_step:'completed',
    shipping_mode:'domestic_express',order_total_usd:'100',freight_cost:'50',blower:'不包风机'});
  const id=order.id;
  store.db.prepare('INSERT INTO finance_order_costs VALUES (?,?,?)').run(id,'350',null);
  const rate=store.orderFinancials(supervisor.id,{action:'profit',id}).profit_rate;
  assert.equal(rate,217.5/650);
  assert.equal((rate*100).toFixed(2),'33.46');
  assert.equal(store.profitAnalysisOrders('2026-12-21')[0].profit_rate,rate);
  assert.equal(store.orderFinancials(supervisor.id,{action:'profits',ids:[id]}).rates[id],rate);
  assert.equal(store.orderProfitRate(order,437.5),0.2);
  assert.equal(store.orderProfitRate(order,567.5),0);
  assert.equal(store.orderProfitRate(order,600),-0.05);
  assert.equal(store.orderProfitRate({...order,order_total_usd:'0'},350),null);
});

test('财务按产品显示工厂，仅在整单工厂唯一时补全缺失项',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-21T08:00:00Z')});
  const {store}=fixture(t);
  const finance=store.upsertAccount({email:'supplier-test@example.com',role:'finance'});
  const list=supplier=>store.financeOrders(finance.id,{action:'list',supplier});
  const products=Array.from({length:9},(_,i)=>({product_id:String(i),product_name:i===8?'碰碰球':'悠波球',
    factory_name:i<6?'甲厂':'',quantity:i+1}));
  const order=store.put('orders',{order_no:'SUP-1',order_date:'2026-12-01',current_step:'delivery',
    freight_cost:'10',factory_name:'甲厂',products});
  store.put('order_factories',{order_id:order.id,factory_name:' 甲厂 '});
  assert.deepEqual(list().orders[0].products.map(p=>p.supplier),Array(9).fill('甲厂'));
  assert.equal(store.all('orders')[0].products[6].factory_name,'');
  store.put('orders',{...order,factory_name:'乙厂',products:products.map((p,i)=>i===8?{...p,factory_name:'丙厂'}:p)});
  const result=list('乙厂');
  assert.equal(result.total,1);
  assert.deepEqual(new Set(result.supplier_options),new Set(['甲厂','乙厂','丙厂']));
  assert.deepEqual(result.orders[0].products.map(p=>p.supplier),[...Array(6).fill('甲厂'),null,null,'丙厂']);
  store.put('orders',{order_no:'SUP-2',order_date:'2026-12-02',freight_cost:'15',products:[{product_name:'未指派'}]});
  assert.equal(list().orders[1].products[0].supplier,null);
  assert.deepEqual(list().orders[1].suppliers,[]);
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cargo-sales-order-'));
  const store = new TencentDataStore(join(dir, 'db.sqlite'));
  t.after(() => { store.db.close(); rmSync(dir, { recursive: true, force: true }); });
  const business = store.upsertAccount({ email: 'demi@inflatable-zone.com', role: 'business' });
  const other = store.upsertAccount({ email: 'sherry@inflatable-zone.com', role: 'business' });
  const rayna = store.upsertAccount({ email: 'rayna@inflatable-zone.com', role: 'business' });
  const follower = store.upsertAccount({ email: 'follow@example.com', role: 'follower' });
  const supervisor = store.upsertAccount({ email: '505863160@qq.com', role: 'follower' });
  return { store, business, other, rayna, follower, supervisor };
}

function fields(extra = {}) {
  return {
    product_name: '城堡', quantity: 2, size: '3 x 2 m', business_name: 'Demi',
    workmanship:'车缝', shipping_mode: 'domestic_sea', blower: '包风机', customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567', abnormal_note: '请加急',
    ...extra
  };
}

function attachImage(store, id) {
  store.put('order_images', { order_id: id, object_path: `${id}/product-image-photo.jpg`, file_name: '产品图片' });
}

test('factory numbers are backfilled from December 1, unique, and reserved after deletion', t => {
  const {store}=fixture(t);
  const insert=store.db.prepare("INSERT INTO records(table_name,record_id,data) VALUES ('orders',?,?)");
  for(const order of [
    {id:'earlier',order_no:'OLD-1',order_date:'2026-11-30'},
    {id:'cutoff',order_no:'#9084',order_date:'2026-12-01'},
    {id:'manual',order_no:'MAN-1',created_at:'2026-11-30T16:00:00Z'},
    {id:'draft',order_no:'DRAFT-1',order_date:'2026-12-01',current_step:'salesperson_draft'},
    {id:'trash',order_no:'TRASH-1',order_date:'2026-12-01',deleted_at:'2026-12-02'}
  ]) insert.run(order.id,JSON.stringify(order));
  assert.equal(store.backfillFactoryOrderNumbers(),2);
  assert.equal(store.backfillFactoryOrderNumbers(),0);
  const rows=Object.fromEntries(store.all('orders').map(row=>[row.id,row]));
  for(const id of ['cutoff','manual']) assert.match(rows[id].factory_order_no,/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{4}$/);
  for(const id of ['earlier','draft','trash']) assert.equal(rows[id].factory_order_no,undefined);
  assert.equal(rows.cutoff.order_no,'#9084');
  const numbers=new Set([rows.cutoff.factory_order_no,rows.manual.factory_order_no]);
  store.remove('orders',['cutoff']);
  assert.throws(()=>store.db.prepare('INSERT INTO factory_order_numbers VALUES (?,?)').run(rows.cutoff.factory_order_no,'different-id'));
  for(let index=0;index<60;index++){
    const created=store.put('orders',{order_no:'NEW-'+index,order_date:'2026-12-02',factory_order_no:rows.cutoff.factory_order_no});
    assert.equal(numbers.has(created.factory_order_no),false);
    numbers.add(created.factory_order_no);
    assert.equal(store.put('orders',{...created,product_name:'已更新'}).factory_order_no,created.factory_order_no);
  }
});

test('the order owner edits the USD total, merchandisers edit freight, and only the supervisor sees the complete rate', t => {
  const { store, business, other, follower, supervisor } = fixture(t);
  const finance = store.upsertAccount({ email: 'costs@example.com', role: 'finance' });
  const { id } = store.put('orders', { order_no: 'FIN-1', order_date:'2026-11-15', current_step: 'production', business_id: business.id, status: 'active', blower:'不包风机' });
  const run = (who, action, values={}) => store.orderFinancials(who.id, { id, action, ...values });
  const readListRate=()=>run(supervisor,'profits',{ids:[id,'missing']}).rates;
  const saveCosts = product_cost => store.financeOrders(finance.id, { id, action: 'save', product_cost });
  assert.deepEqual(readListRate(),{});
  assert.deepEqual(run(business, 'save_total', { order_total_usd: '100.00' }), { order_total_usd: '100' });
  assert.deepEqual(run(follower, 'save_freight', { freight_cost: '50' }), { freight_cost: '50' });
  assert.equal(run(supervisor, 'profit').profit_rate, null);
  assert.deepEqual(readListRate(),{[id]:null});
  saveCosts('100');
  assert.equal(run(supervisor, 'profit').profit_rate, 467.5 / 650);
  assert.deepEqual(readListRate(),{[id]:467.5 / 650});
  assert.deepEqual(run(follower, 'save_freight', { freight_cost: '0' }), { freight_cost: '0' });
  assert.deepEqual(run(follower, 'freight'), { freight_cost: '0' });
  assert.equal(run(supervisor, 'profit').profit_rate, 517.5 / 650);
  assert.deepEqual(readListRate(),{[id]:517.5 / 650});
  run(business, 'save_total', { order_total_usd: '0' });
  assert.equal(run(supervisor, 'profit').profit_rate, null);
  assert.throws(() => run(follower, 'profit'), { status: 403 });
  for(const account of [follower,business,finance]) assert.throws(()=>run(account,'profits',{ids:[id]}),{status:403});
  assert.throws(() => run(other, 'save_total', { order_total_usd: '900' }), { status: 404 });
  assert.throws(() => run(finance, 'freight'), { status: 403 });
  assert.throws(() => run(follower, 'save_freight', { freight_cost: '-1' }), { status: 400 });
  assert.equal(store.visibleRows('orders', follower.id)[0].order_total_usd, undefined);
  assert.equal(store.visibleRows('orders', business.id)[0].freight_cost, undefined);
});

test('supervisor profit uses complete product costs without adding the old order-level amount', t => {
  const { store, supervisor }=fixture(t);
  const finance=store.upsertAccount({email:'per-product-costs@example.com',role:'finance'});
  const products=[{product_id:'a',product_name:'滑梯',blower:'包风机'},{product_id:'b',product_name:'城堡',blower:'包气泵'}];
  const order=store.put('orders',{order_no:'COST-LINES',order_date:'2026-12-01',current_step:'production',order_total_usd:'100',freight_cost:'20',products});
  store.db.prepare('INSERT INTO finance_order_costs VALUES (?,?,?)').run(order.id,'75','5');
  const read=()=>store.financeOrders(finance.id,{action:'list'}).orders[0];
  const save=(product_key,product_cost,blower_cost)=>store.financeOrders(finance.id,{id:order.id,action:'save',product_key,product_cost,blower_cost});
  const rate=()=>store.orderFinancials(supervisor.id,{id:order.id,action:'profit'}).profit_rate;
  const [first,second]=read().product_cost_rows;
  assert.equal(first.costs.product_cost,null);
  assert.equal(rate(),null);
  save(first.key,'','');
  assert.equal(rate(),null);
  assert.equal(save(first.key,'100.10','0').total_cost,null);
  assert.equal(rate(),null);
  assert.equal(save(second.key,'50.20','5').total_cost,null);
  assert.equal(rate(),null);
  const priced=store.put('orders',{...order,order_equipment:{
    'id:a':{type:'风机',specs:[{quantity:1,watts:'1100',model:'blower-1100-standard'},{quantity:2,watts:'1100',model:'blower-1100-commercial'}]},
    'id:b':{type:'气泵',specs:[{quantity:3,watts:'500',model:'pump-500'}]}
  }});
  assert.equal(read().total_cost,'5280.3');
  assert.deepEqual(read().products[1].equipment.map(({model_label,watts})=>[model_label,watts]),[['600W 气泵','600']]);
  assert.equal(rate(),-4682.8/650);
  store.put('orders',{...priced,products:[products[1],products[0]]});
  assert.deepEqual(read().product_cost_rows.map(row=>row.costs.product_cost),['50.2','100.1']);
  assert.equal(read().costs.product_cost,'75');
});

test('supervisor profit analysis filters by shipping window, claim status and November 5 cutoff', t => {
  const {store,supervisor,business,follower}=fixture(t);
  const base={current_step:'production',product_name:'滑梯',order_total_usd:'100',freight_cost:'0',blower:'不包风机',shipping_mode:'domestic_express'};
  store.put('orders',{...base,id:'before',order_no:'PRIOR',order_date:'2026-11-04'});
  store.put('orders',{...base,id:'on',order_no:'ON',order_date:'2026-11-05'});
  store.put('orders',{...base,id:'new',order_no:'NEW',order_date:'2026-11-06',freight_cost:null});
  store.put('orders',{...base,id:'draft',order_no:'DRAFT',order_date:'2026-11-07',current_step:'salesperson_draft'});
  store.put('orders',{...base,id:'trash',order_no:'TRASH',order_date:'2026-11-07',deleted_at:'2026-11-08'});
  store.put('orders',{...base,id:'express-seven',order_no:'EXP-7',order_date:'2026-12-07'});
  store.put('orders',{...base,id:'express-six',order_no:'EXP-6',order_date:'2026-12-08'});
  store.put('orders',{...base,id:'warehouse-seven',order_no:'WH-7',order_date:'2026-12-07',shipping_mode:'overseas_warehouse'});
  store.put('orders',{...base,id:'warehouse-six',order_no:'WH-6',order_date:'2026-12-08',shipping_mode:'overseas_warehouse'});
  store.put('orders',{...base,id:'sea-fifteen',order_no:'SEA-15',order_date:'2026-11-29',shipping_mode:'domestic_sea'});
  store.put('orders',{...base,id:'sea-fourteen',order_no:'SEA-14',order_date:'2026-11-30',shipping_mode:'domestic_sea_port'});
  store.put('orders',{...base,id:'port-fifteen',order_no:'PORT-15',order_date:'2026-11-29',shipping_mode:'domestic_sea_port'});
  store.put('orders',{...base,id:'unclaimed',order_no:'UNCLAIMED',order_date:'2026-11-10',current_step:'sales_supplement'});
  store.put('orders',{...base,id:'air',order_no:'AIR',order_date:'2026-11-10',shipping_mode:'air_freight'});
  store.put('orders',{...base,id:'mixed',order_no:'MIXED',order_date:'2026-12-07',current_step:'batch_shipping'});
  store.put('order_shipments',{order_id:'mixed',shipping_mode:'domestic_sea'});
  store.db.prepare('INSERT INTO finance_order_costs VALUES (?,?,?)').run('on','100',null);
  const orders=store.profitAnalysisOrders('2026-12-14');
  assert.deepEqual(orders.map(row=>row.id),['express-seven','warehouse-seven','port-fifteen','sea-fifteen','on']);
  const complete=orders.find(row=>row.id==='on');
  const incomplete=orders.find(row=>row.id==='express-seven');
  assert.equal(complete.total_cost,'100');
  assert.equal(complete.freight_cost,'0');
  assert.equal(complete.profit_rate,store.orderFinancials(supervisor.id,{id:'on',action:'profit'}).profit_rate);
  assert.equal(incomplete.total_cost,null);
  assert.equal(incomplete.freight_cost,'0');
  assert.equal(incomplete.profit_rate,null);
  for(const actor of [business,follower]){
    assert.throws(()=>store.orderFinancials(actor.id,{action:'profit_analysis'}),{status:403});
  }
});

test('salespeople can fill missing list totals from December 1, including unclaimed orders', t => {
  const { store, business, other, follower } = fixture(t);
  const enter = (who, order, order_total_usd) => store.orderFinancials(who.id, {
    id: order.id, action: 'fill_total', order_total_usd
  });
  const order = store.put('orders', { order_no:'AMOUNT-1', current_step:'production', business_id:business.id, order_date:'2026-12-01' });
  const older = store.put('orders', { ...order, id:'order-before-december', order_no:'AMOUNT-2',
    order_date:'2026-11-30', created_at:'2026-12-01T01:00:00Z' });
  assert.throws(() => enter(business, older, '10'), { status:400 });
  assert.throws(() => enter(other, order, '10'), { status:404 });
  assert.throws(() => enter(follower, order, '10'), { status:403 });
  assert.deepEqual(enter(business, order, '0'), { order_total_usd:'0' });
  assert.deepEqual(enter(business, order, '40'), { order_total_usd:'0', already_saved:true });
  const unclaimed = store.put('orders', { order_no:'#9111', current_step:'sales_supplement',
    shopify_order_id:'gid://shopify/Order/9111', created_at:'2026-11-30T16:00:00Z' });
  assert.deepEqual(enter(other, unclaimed, '70.50'), { order_total_usd:'70.5' });
  const saved = store.visibleRows('orders', business.id).find(row => row.id === unclaimed.id);
  assert.equal(saved.current_step,'sales_supplement');
  assert.equal(saved.order_total_usd,'70.5');
});

test('merchandisers can fill missing freight on the December 1 order list and edit it from details', t => {
  const { store, business, follower, supervisor } = fixture(t);
  const order = store.put('orders', { order_no:'FREIGHT-1', current_step:'production', business_id:business.id,
    order_date:'2026-12-01', order_total_usd:'500' });
  const older = store.put('orders', { order_no:'FREIGHT-2', current_step:'production', order_date:'2026-11-30', freight_cost:'25' });
  const fill = (actor, row, freight_cost) => store.orderFinancials(actor.id, { id:row.id, action:'fill_freight', freight_cost });
  const visible = (actor, row) => store.homeCoreSnapshot(actor.id).orders.find(item => item.id === row.id);
  assert.equal(visible(follower, order).freight_cost,undefined);
  assert.throws(() => fill(follower, older, '30'), { status:400 });
  assert.throws(() => fill(business, order, '10'), { status:403 });
  assert.throws(() => fill(supervisor, order, '10'), { status:403 });
  assert.deepEqual(fill(follower, order, '0'), { freight_cost:'0' });
  assert.deepEqual(fill(follower, order, '30'), { freight_cost:'0', already_saved:true });
  store.orderFinancials(follower.id,{id:order.id, action:'save_freight', freight_cost:'12.50'});
  assert.equal(visible(follower,order).freight_cost,'12.5');
  assert.equal(visible(follower,order).order_total_usd,undefined);
  assert.equal(visible(business,order).freight_cost,undefined);
  assert.equal(visible(supervisor,order).freight_cost,undefined);
  assert.equal(visible(follower,older).freight_cost,undefined);
});

test('merchandiser equipment models reach finance by product and are priced by quantity', t => {
  const { store, business, follower } = fixture(t);
  const finance = store.upsertAccount({ email:'equipment-finance@example.com', role:'finance' });
  const products = [
    {product_id:'a', product_name:'滑梯', quantity:2, blower:'包风机'},
    {product_id:'b', product_name:'水球', quantity:3, blower:'无风机'},
    {product_id:'c', product_name:'气垫', quantity:4, blower:'包气泵'},
    {product_id:'d', product_name:'城堡', quantity:1}
  ];
  const order = store.put('orders', {order_no:'EQUIP-1', order_date:'2026-12-01', current_step:'production', business_id:business.id, products});
  const request = (actor, action, values={}) => store.orderFinancials(actor.id,{id:order.id,action,...values});
  const {rows,version} = request(follower,'equipment');
  assert.equal(rows[1].excluded,true);
  assert.deepEqual(rows[1].specs,[]);
  assert.throws(() => request(business,'equipment'),{status:403});
  assert.throws(() => request(finance,'equipment'),{status:403});
  const items = [
    {key:'id:a',specs:[{quantity:'2',model:'blower-750'},{quantity:'1',model:'blower-1100-standard'}]},
    {key:'id:c',specs:[{quantity:'3',model:'pump-600'},{quantity:'1',model:'pump-800'}]},
    {key:'id:d',specs:[{quantity:'1',model:'blower-950'},{quantity:'2',model:'pump-1200'}]}
  ];
  assert.throws(() => request(follower,'save_equipment',{version,items:[items[0],{...items[1],specs:[{quantity:'4',model:'pump-999'}]},items[2]]}),{status:400});
  assert.throws(() => request(follower,'save_equipment',{version,items:[items[0],{...items[1],specs:[{quantity:'4',model:''}]},items[2]]}),{status:400});
  assert.throws(() => request(follower,'save_equipment',{version,items:[{...items[0],specs:[{quantity:'',model:'blower-750'}]},items[1],items[2]]}),{status:400});
  const firstSave=request(follower,'save_equipment',{version,items});
  assert.notEqual(firstSave.version,version);
  assert.throws(() => request(follower,'save_equipment',{version,items}),{status:409});
  const nextItems=items.map((item,index)=>index===1?{...item,specs:[{quantity:'3',model:'pump-1800'},item.specs[1]]}:item);
  const nextSave=request(follower,'save_equipment',{version:firstSave.version,items:nextItems});
  assert.notEqual(nextSave.version,firstSave.version);
  const snapshot = store.homeCoreSnapshot(follower.id).orders[0];
  assert.equal(snapshot.order_equipment,undefined);
  const modelNames=['750W 风机','1100W 普通风机','1800W 气泵','800W 气泵','950W 风机','1200W 气泵'];
  assert.deepEqual(snapshot.equipment_summary.map(item=>item.model_label),modelNames);
  request(follower,'save_freight',{freight_cost:'10'});
  const financeOrder = () => store.financeOrders(finance.id,{action:'list'}).orders[0];
  assert.equal(financeOrder().blower_count,4);
  assert.deepEqual(financeOrder().equipment.map(item=>item.model_label),modelNames);
  assert.deepEqual(financeOrder().product_cost_rows.map(({costs})=>costs.blower_cost),['3000','0','3150','2220']);
  const saved = store.all('orders').find(row=>row.id===order.id);
  store.put('orders',{...saved,products:products.map((product,index)=>
    index===2?{...product,product_name:products[0].product_name}:product)});
  const [blower,,pump]=financeOrder().products;
  assert.equal(blower.product_name,pump.product_name);
  assert.deepEqual(blower.equipment.map(item=>[item.type,item.watts]),[['风机','750'],['风机','1100']]);
  assert.deepEqual(pump.equipment.map(item=>[item.type,item.watts]),[['气泵','1800'],['气泵','800']]);
  store.put('orders',{...saved,products:[{...products[0],blower:'不包风机'},...products.slice(1)]});
  assert.equal(financeOrder().blower_count,1);
  assert.equal(financeOrder().equipment.some(item=>item.product_name==='滑梯'),false);

  store.put('orders',{...saved,order_equipment:{'id:a':{type:'风机',watts:'750'}}});
  assert.deepEqual(request(follower,'equipment').rows[0].specs,[{quantity:2,watts:'750',model:'blower-750'}]);
  assert.equal(financeOrder().product_cost_rows[0].costs.blower_cost,'1800');
  store.db.prepare('INSERT INTO finance_product_costs VALUES (?,?,?,?)').run(order.id,'id:a','200','1800');
  store.put('orders',{...saved,order_equipment:{'id:a':{type:'风机',specs:[{quantity:2,watts:'1100'}]}}});
  const fallback=store.financeOrders(finance.id,{action:'save',id:order.id,product_key:'id:a',product_cost:'250',blower_cost:'1'});
  assert.equal(fallback.blower_cost,'1800');
  assert.deepEqual(request(follower,'equipment').rows[0].specs,[{quantity:2,watts:'1100'}]);
  store.put('orders',{...saved,order_equipment:{'id:a':{type:'风机',specs:[{quantity:1,watts:'1500'}]}}});
  assert.equal(financeOrder().product_cost_rows[0].costs.blower_cost,'1680');
});

test('saved manual drafts keep incomplete lines and images private until formal placement', t => {
  const {store,business,other,follower}=fixture(t);
  const request=(action, data={})=>store.salespersonOrder(business.id,{action,...data});
  const {id}=request('draft');
  const path=`${id}/product-image-draft-${business.id}--sample.png`;
  store.put('order_images',{order_id:id,object_path:path});
  const partial={id,order_no:'DRAFT-1',business_name:'Demi',products:[
    {product_name:'Incomplete Title',quantity:'2',workmanship:'车缝+高温',image_paths:[path]}, {size:'3 米',workmanship:'待工厂确认'}
  ]};
  const first=request('save_draft',partial);
  assert.deepEqual(request('save_draft',partial),first);
  assert.equal(request('list_drafts')[0].id,id);
  assert.equal(request('get_draft',{id}).draft.products[0].workmanship,'车缝+高温');
  assert.equal(request('get_draft',{id}).draft.products[1].workmanship,'待工厂确认');
  assert.equal(request('get_draft',{id}).draft.products[1].size,'3 米');
  assert.deepEqual(request('get_draft',{id}).draft.products[0].image_paths,[path]);
  assert.equal(store.all('order_events').some(row=>row.order_id===id),false);
  assert.equal(store.canReadObject(business.id,path),true);
  assert.equal(store.canReadObject(other.id,path),false);
  assert.equal(store.canReadObject(follower.id,path),false);
  assert.deepEqual(store.salespersonOrder(other.id,{action:'list_drafts'}),[]);
  assert.throws(()=>store.salespersonOrder(other.id,{action:'get_draft',id}),{status:409});
  assert.throws(()=>request('place',{...partial,draft_updated_at:first.updated_at}),/产品名称须含中文/);
  assert.throws(()=>request('discard',{id}),{status:409});
  const revised=request('save_draft',{...partial,draft_updated_at:first.updated_at,shipping_mode:'domestic_sea',order_total_usd:'150.25'});
  assert.equal(request('get_draft',{id}).draft.order_total_usd,'150.25');
  assert.notEqual(revised.updated_at,first.updated_at);
  assert.throws(()=>request('save_draft',{...partial,draft_updated_at:first.updated_at,order_no:'STALE'}),{status:409});
  const ready={id,...fields({order_no:'DRAFT-1'}),order_total_usd:'150.25',products:[{...fields(),requirements:'加急',image_paths:[path]}]};
  assert.throws(()=>request('place',{...ready,draft_updated_at:first.updated_at}),{status:409});
  assert.equal(request('place',{...ready,draft_updated_at:revised.updated_at}).current_step,'follower_create');
  assert.equal(store.canReadObject(follower.id,path),true);
  assert.deepEqual(request('list_drafts'),[]);
});

test('Shopify drafts are per salesperson and do not claim or change the shared order', t => {
  const {store,business,other,follower}=fixture(t);
  const {id}=store.importShopifyOrder({id:'gid://shopify/Order/9000',order_no:'#9000',products:[{product_name:'Imported Title'}]});
  const path=`${id}/product-image-draft-${business.id}--sample.png`;
  const otherPhoto=`${id}/product-image-draft-${other.id}--second.png`;
  store.put('order_images',{order_id:id,object_path:path});
  store.put('order_images',{order_id:id,object_path:otherPhoto});
  const partial={id,action:'save_draft',order_no:'#9000',business_name:'Demi',products:[{product_name:'未完成',image_paths:[path]}]};
  const draft=store.salespersonOrder(business.id,partial);
  assert.equal(store.salespersonOrder(other.id,{action:'get_draft',id}).draft,null);
  assert.equal(store.salespersonOrder(business.id,{action:'get_draft',id}).order.products[0].product_name,'Imported Title');
  assert.equal(store.visibleRows('orders',follower.id).find(row=>row.id===id).current_step,'sales_supplement');
  assert.equal(store.visibleRows('order_images',other.id).some(row=>row.object_path===path),false);
  assert.equal(store.canUploadShopifyProductImage(other.id,path),false);
  assert.throws(()=>store.salespersonOrder(other.id,partial),/图片无效/);
  store.salespersonOrder(other.id,{...partial,products:[{product_name:'另一份草稿',image_paths:[otherPhoto]}]});
  const product={...fields(),requirements:'加急',image_paths:[path]};
  assert.equal(store.shopifyHandoff(business.id,{action: 'place', order_total_usd:'100',id,business_name:'Demi',products:[product],draft_updated_at:draft.updated_at}).current_step,'follower_create');
  assert.deepEqual(store.salespersonOrder(other.id,{action:'list_drafts'}),[]);
  assert.equal(store.canReadObject(follower.id,path),true);
  assert.equal(store.canReadObject(follower.id,otherPhoto),false);
});

test('custom order numbers reject digits only, including a leading hash', () => {
  assert.equal(isPurelyNumericOrderNumber('9052'), true);
  assert.equal(isPurelyNumericOrderNumber('#9052'), true);
  assert.equal(isPurelyNumericOrderNumber('  #9052  '), true);
  assert.equal(isPurelyNumericOrderNumber('IZ-9052'), false);
  assert.equal(isPurelyNumericOrderNumber('#IZ-9052'), false);
  assert.equal(isPurelyNumericOrderNumber('9052A'), false);
  assert.equal(CUSTOM_ORDER_NUMBER_RULE, '不能是纯数字，也不能是纯 # 加数字');
});

test('a salesperson 新建下单 lands in 待跟单创建订单 for everyone, without an official order date', t => {
  const { store, business, other, rayna, follower, supervisor } = fixture(t);
  assert.throws(() => store.salespersonOrder(follower.id, { action: 'draft' }), error => error.status === 403);
  assert.throws(() => store.salespersonOrder(supervisor.id, { action: 'draft' }), error => error.status === 403);
  const draft = store.salespersonOrder(business.id, { action: 'draft' });
  assert.equal(store.visibleRows('orders', business.id).some(row => row.id === draft.id), false);
  assert.equal(store.visibleRows('orders', supervisor.id).some(row => row.id === draft.id), false);
  assert.equal(store.canUploadShopifyProductImage(business.id, `${draft.id}/product-image-photo.jpg`), true);
  assert.equal(store.canUploadShopifyProductImage(other.id, `${draft.id}/product-image-photo.jpg`), false);
  assert.throws(() => store.salespersonOrder(business.id, { action: 'place', order_total_usd:'100', id: draft.id, ...fields({ order_no: 'IZ-200' }) }), error => error.status === 400 && /图片/.test(error.message));
  attachImage(store, draft.id);
  for (const order_no of ['9052', '#9052', '  #9052  ']) {
    assert.throws(() => store.salespersonOrder(business.id, { action: 'place', order_total_usd:'100', id: draft.id, ...fields({ order_no }) }), error => error.status === 400 && error.message === '自定义订单号' + CUSTOM_ORDER_NUMBER_RULE);
  }
  assert.throws(() => store.salespersonOrder(business.id, { action: 'place', order_total_usd:'100', id: draft.id, ...fields({ order_no: 'IZ-200', abnormal_note: '' }) }), error => error.status === 400);
  store.put('orders', { id: 'taken', order_no: 'IZ-100', business_name: 'Sherry', business_id: other.id, current_step: 'production' });
  assert.throws(() => store.salespersonOrder(business.id, { action: 'place', order_total_usd:'100', id: draft.id, ...fields({ order_no: '#iz-100' }) }), error => error.status === 409);
  assert.throws(() => store.salespersonOrder(follower.id, { action: 'place', order_total_usd:'100', id: draft.id, ...fields({ order_no: 'IZ-200' }) }), error => error.status === 403);
  assert.throws(() => store.salespersonOrder(business.id, { action: 'place', id: draft.id, ...fields({ order_no: 'IZ-200' }) }), /请填写订单总金额/);
  const placed = store.salespersonOrder(business.id, { action: 'place', order_total_usd:'100', id: draft.id, ...fields({ order_no: 'IZ-200', order_date: '2020-01-01' }) });
  const waiting = store.all('orders').find(row => row.id === placed.id);
  assert.equal(waiting.current_step, 'follower_create');
  assert.equal(waiting.order_no, 'IZ-200');
  assert.equal(waiting.order_date, undefined);
  assert.equal(waiting.shopify_order_id, undefined);
  assert.equal(waiting.business_id, business.id);
  assert.equal(waiting.blower, '包风机');
  assert.equal(store.canReadOrder(other.id, waiting), true);
  assert.equal(store.canReadOrder(rayna.id, waiting), true);
  assert.equal(store.canReadOrder(follower.id, waiting), true);
  assert.equal(store.visibleRows('orders', rayna.id).some(row => row.id === waiting.id), true);
  const shopifyWaiting = store.put('orders', { id: 'shop-wait', order_no: '#9080', shopify_order_id: 'gid://shopify/Order/9080', current_step: 'follower_create', business_name: 'Demi', business_id: business.id });
  assert.equal(store.canReadOrder(rayna.id, shopifyWaiting), false);
  const later = store.put('orders', { id: 'later-shared', order_no: 'LATER-1', current_step: 'production', salesperson_shared: true, business_name: 'Demi', business_id: business.id });
  assert.equal(store.canReadOrder(rayna.id, later), false);
  assert.throws(() => store.mutate('orders', 'POST', new URL('http://local/rest/v1/orders'), { order_no: 'X-1', current_step: 'follower_create' }, follower.id), error => error.status === 403);
  store.put('partners', { id: 'factory-a', kind: 'factory', name: 'Factory A', active: true });
  store.shopifyHandoff(supervisor.id, { action: 'assign_factory', id: waiting.id, factory_name: 'Factory A' });
  const beforeCreate = Date.now();
  const created = store.shopifyHandoff(follower.id, {
    action: 'create', id: waiting.id, order_no: 'IZ-200', order_date: '2020-01-01', product_name: 'Castle',
    size: '3 x 2 m', quantity: 2, customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567', business_name: 'Demi', destination_country: '美国',
    inventory_mode: 'production', needs_rendering: false, shipping_mode: 'domestic_sea', blower: '包风机',
    requirements: '请加急', factory_name: 'Factory A', factory_names: ['Factory A'], current_step: 'production'
  });
  const order = store.all('orders').find(row => row.id === created.id);
  assert.equal(order.current_step, 'business_placed');
  assert.equal(order.order_date, beijingOrderDate());
  assert.notEqual(order.order_date, '2020-01-01');
  assert.equal(order.shopify_order_id, undefined);
  const started = Date.parse(order.step_started_at);
  assert.ok(started >= beforeCreate && started <= Date.now());
  assert.equal(order.step_deadline, null);
  assert.equal(store.canReadOrder(rayna.id, order), false);
  assert.equal(store.canReadOrder(business.id, order), true);
  assert.equal(store.canReadOrder(follower.id, order), true);
  const manual = store.mutate('orders', 'POST', new URL('http://local/rest/v1/orders'), {
    blower: '不包风机', order_no: 'MANUAL-9', order_date: '2026-11-22', product_name: 'Manual', quantity: 1, business_name: 'Demi', current_step: 'production',
    customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567'
  }, follower.id)[0];
  assert.equal(manual.order_date, '2026-11-22');
  assert.equal(manual.current_step, 'production');
  const shopify = store.importShopifyOrder({ id: 'gid://shopify/Order/9052', order_no: '#9052', product_name: 'Mat', quantity: 1, image_urls: ['https://cdn.shopify.com/9052.jpg'] });
  store.shopifyHandoff(business.id, { action: 'place', workmanship:'车缝', order_total_usd:'100', id: shopify.id, order_no: '#9052', product_name: '垫子', quantity: 1, business_name: 'Demi', shipping_mode: 'other', blower: '包风机', customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567', abnormal_note: '备注' });
  assert.equal(store.all('orders').find(row => row.id === shopify.id).order_no, '#9052');
});

test('the salesperson button and custom-number label stay separate from Shopify and merchandiser forms', () => {
  const app = readFileSync(new URL('../app-v2.js', import.meta.url), 'utf8');
  assert.match(app, /profile\?\.role==='business'\?`<button class="primary compact-new-order" id="newSalesOrder">＋ 新建下单<\/button><button[^>]*id="salespersonDrafts">我的草稿<\/button>/);
  assert.match(app, /id="newOrder">＋ 创建订单/);
  assert.match(app, /<label>自定义订单号 \*<input name="order_no" required><small class="order-no-hint">不能是纯数字，也不能是纯 # 加数字<\/small><span class="order-no-reminder" hidden><\/span><\/label>/);
  assert.match(app, /<label>后台订单号 \*<input name="order_no" required value="/);
  assert.match(app, /<button class="primary" type="submit" disabled>下单<\/button>/);
  assert.match(app, /salespersonOrderForm[\s\S]*bindSalespersonDraftForm\(form/);
  assert.match(app, /<h2>待业务员认领下单<\/h2>/);
  assert.match(app, /自定义订单号不能是纯数字，也不能是纯 # 加数字/);
  const shopifyForm = app.slice(app.indexOf('function openShopifyPlace'), app.indexOf('function openShopifyCreate'));
  assert.equal(shopifyForm.includes('不能是纯数字，也不能是纯 # 加数字'), false);
  assert.equal(app.includes('后台订单号不能是纯数字'), false);
  assert.match(app, /客户地址和联系信息 \*<textarea name="customer_info" required><\/textarea><small class="customer-info-hint">必须包含地址、邮箱和电话<\/small>/);
  assert.match(app, /客户地址和联系信息 \*<textarea name="customer_info" required>\$\{esc\(o\.customer_info\|\|''\)\}<\/textarea><small class="customer-info-hint">必须包含地址、邮箱和电话<\/small>/);
  assert.match(app, /customerRule\?'<small class="customer-info-hint">必须包含地址、邮箱和电话<\/small>/);
  assert.match(app, /openSalespersonOrder[\s\S]*bindCustomerInfoRule\(form\)/);
  assert.match(app, /openShopifyPlace[\s\S]*bindCustomerInfoRule\(form\)/);
  assert.match(app, /orderForm\(true,true\)/);
  const edit = app.slice(app.indexOf('function editExisting'), app.indexOf('function editExisting') + 1800);
  assert.equal(edit.includes('bindCustomerInfoRule'), false);
  assert.equal(edit.includes('customerInfoReminder'), false);
});

test('manual multi-product orders preserve line quantities, requirements and independent uploaded images', t => {
  const {store,business,follower,supervisor}=fixture(t);
  const {id}=store.salespersonOrder(business.id,{action:'draft'});
  const photoA=id+'/product-image-a.jpg', photoB=id+'/product-image-b.jpg';
  for(const object_path of [photoA,photoB])store.put('order_images',{order_id:id,object_path});
  const products=[
    {product_name:'城堡',quantity:2,size:'3 米',blower:'包风机',workmanship:'车缝',requirements:'红色',image_paths:[photoA]},
    {product_name:'拱门 Arch',quantity:3,size:'5 米',blower:'不包气泵',workmanship:'车缝+高温',requirements:'蓝色',image_paths:[photoB]}
  ];
  const {abnormal_note: _note, ...common}=fields({order_no:'MULTI-1'});
  assert.throws(()=>store.salespersonOrder(business.id,{...common,action: 'place', order_total_usd:'100',id,products:[{...products[0],image_paths:['other/product-image.jpg']}]}),/图片无效/);
  assert.throws(()=>store.salespersonOrder(business.id,{...common,action: 'place', order_total_usd:'100',id,products:[products[0],{...products[1],requirements:''}]}),/第 2 行/);
  assert.throws(()=>store.salespersonOrder(business.id,{...common,action: 'place', order_total_usd:'100',id,products:[products[0],{...products[1],product_name:'Arch'}]}),/产品名称须含中文/);
  store.salespersonOrder(business.id,{...common,action: 'place', order_total_usd:'100',id,products});
  const saved=store.all('orders').find(order=>order.id===id);
  assert.equal(saved.quantity,5);
  assert.equal(saved.products[1].product_name,'拱门 Arch');
  assert.deepEqual(saved.products.map(row=>[row.requirements,row.image_paths[0]]),[['红色',photoA],['蓝色',photoB]]);
  store.shopifyHandoff(supervisor.id,{action:'assign_factory',id,factory_name:'库存'});
  store.shopifyHandoff(follower.id,{...common,action:'create',id,factory_name:'库存',destination_country:'美国',current_step:'production'});
  const official=store.all('orders').find(order=>order.id===id);
  assert.deepEqual(official.products.map(p=>p.workmanship),['车缝','车缝+高温']);
  assert.equal(official.quantity,5);
  assert.deepEqual(official.products.map(p=>p.blower),['包风机','不包气泵']);
  const equipment=()=>store.orderFinancials(follower.id,{id,action:'shipping_form'});
  const {rows,version}=equipment();
  assert.equal(rows[0].requiredType,'风机');
  assert.equal(rows[1].excluded,true);
  const save=model=>store.orderFinancials(follower.id,{id,action:'save_equipment',version,
    items:[{key:rows[0].key,specs:[{model,quantity:2}]}]});
  assert.throws(()=>save('pump-600'),{status:400});
  save('blower-750');
  const costs=()=>{const current=store.all('orders').find(o=>o.id===id);
    return store.financeCostRows(current,current.products).lines.map(line=>line.costs.blower_cost)};
  assert.deepEqual(costs(),['1800','0']);
  store.updateSalespersonSupplement(business.id,{...common,id,products:[{...official.products[0],blower:'包气泵'},official.products[1]]});
  assert.deepEqual(costs(),[null,'0']);
  assert.equal(equipment().rows[0].requiredType,'气泵');
  assert.deepEqual(equipment().rows[0].specs,[]);
  assert.deepEqual(official.products,saved.products);
});
