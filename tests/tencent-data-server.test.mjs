import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { TencentDataStore } from '../server/tencent-data-core.mjs';

async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close(error => error ? reject(error) : resolvePort(port));
    });
  });
}

async function waitForHealth(baseUrl, child) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw Error(`data server exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  throw Error('data server did not become healthy');
}

test('错误密码只返回 400，不会导致本地数据服务退出', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'cargo-pulse-server-'));
  const port = await freePort();
  const store = new TencentDataStore(join(dataDir, 'test.sqlite'));
  store.put('app_settings', { key: 'business_invite', value: 'business-test-invite' });
  store.upsertAccount({ email: '505863160@qq.com', password: 'supervisor-password', role: 'follower' });
  const impersonationTarget = store.upsertAccount({ email: 'target@example.com', password: 'target-password', role: 'business' });
  store.upsertAccount({ email: 'resource-follower@example.com', password: 'follower-password', role: 'follower' });
  store.put('internal_resource_tables', { resource_key: 'logistics', headers: ['产品'], rows: [['原始值']] });
  store.put('orders', { id: 'tracking-order', order_no: 'TRACK-1', freight_cost:'10', order_date:'2026-11-15', customer_info: 'Customer customer@example.com', current_step: 'ocean_transit' });
  store.put('order_events', { id: 'tracking-event', order_id: 'tracking-order', step_key: 'ocean_transit', note: 'tracking:SHIP123' });
  store.put('orders', { id: 'second-order', order_no: 'TRACK-2', freight_cost:'10', created_at:'2026-11-14T16:00:00Z' });
  store.put('orders', {id:'factory-handoff',order_no:'HANDOFF-1',order_date:'2025-01-01',current_step:'business_placed',factory_name:'Factory A'});
  store.put('order_events', {id:'factory-start',order_id:'factory-handoff',step_key:'business_placed'});
  store.put('orders',{id:'ship-required',order_no:'SHIP-NEW',order_date:'2026-12-01',current_step:'production',blower:'包气泵'});
  store.put('orders',{id:'ship-before',order_no:'SHIP-OLD',order_date:'2026-12-01',current_step:'production',blower:'包风机'});
  store.put('orders',{id:'ship-split',order_no:'SHIP-SPLIT',order_date:'2026-12-01',current_step:'production',split_shipping:true,quantity:2,blower:'包气泵'});
  store.db.prepare("INSERT INTO records(table_name,record_id,data) VALUES ('orders',?,?)").run('backfill-factory-number',JSON.stringify({
    id:'backfill-factory-number',order_no:'BACKFILL-1',order_date:'2026-12-01',current_step:'production',
    products:[{product_name:'测试城堡',quantity:2,workmanship:'车缝+高温'},{product_name:'测试帐篷',quantity:1,workmanship:'车缝'}]
  }));
  store.put('orders', {id:'shopify-pending-delete',order_no:'#TEST-DELETE',shopify_order_id:'gid://shopify/Order/12345',current_step:'sales_supplement'});
  store.put('orders', {id:'finance-order',order_no:'FIN-1', freight_cost:'10',order_date:'2026-12-01',current_step:'production',customer_info:'private@example.com',
    factory_name:'工厂一',tracking_no:'SECRET-TRACKING',business_name:'Sherry',products:[
      {product_name:'滑梯',size:['4m','5m'],quantity:2,requirements:'蓝色',blower:'包风机',factory_name:'工厂一',
        image_urls:['https://example.test/slide-front.png','https://example.test/slide-back.png'],
        image_paths:['finance-order/product-image-selected.png','finance-order/product-image-extra.png']}
    ]});
  store.put('orders', {id:'finance-multi',order_no:'MULTI-1', freight_cost:'10',order_date:'2026-11-15',current_step:'production',factory_name:'工厂一',products:[
    {product_name:'滑道',quantity:2,blower:'风机',factory_name:'工厂一'},
    {product_name:'气垫',quantity:4,blower:'包气泵',factory_name:'工厂二'},
    {product_name:'球门',quantity:3,blower:'包风机',factory_name:'工厂二'},
    {product_name:'旧产品',quantity:1}
  ]});
  store.put('order_factories',{order_id:'finance-multi',factory_name:'工厂二'});
  store.put('order_factories',{order_id:'finance-multi',factory_name:'工厂一'});
  store.put('orders', {id:'finance-legacy',order_no:'LEGACY-1', freight_cost:'10',order_date:'2026-11-30',current_step:'production',
    factory_name:'工厂一、工厂二',product_name:'水球',quantity:2,blower:'不包风机'});
  store.put('orders', {id:'finance-before-cutoff',order_no:'OLD-FIN-1', freight_cost:'10',order_date:'2026-11-14',created_at:'2026-11-15T10:00:00Z',factory_name:'旧供应商'});
  store.put('orders', {id:'finance-before-cutoff-utc',order_no:'OLD-FIN-2', freight_cost:'10',created_at:'2026-11-14T15:59:59Z'});
  store.put('order_images',{order_id:'finance-before-cutoff',object_path:'finance-before-cutoff/product-image-old.png'});
  for(const name of ['product-image-selected.png','product-image-extra.png','product-image-orphan.png','delivery-proof-test.png']){
    store.put('order_images',{order_id:'finance-order',object_path:'finance-order/'+name});
  }
  store.put('orders',{id:'finance-draft',order_no:'FIN-DRAFT',current_step:'salesperson_draft'});
  store.put('orders',{id:'finance-deleted',order_no:'FIN-DELETED',factory_name:'已删除供应商',deleted_at:'2026-01-01'});
  store.db.close();
  const child = spawn(process.execPath, [resolve('server/tencent-data-server.mjs')], {
    env: {
      ...process.env,
      PORT: String(port),
      CARGO_PULSE_DATA_DIR: dataDir,
      CARGO_PULSE_DB: join(dataDir, 'test.sqlite'),
      CARGO_PULSE_ORDER_UPLOADS: join(dataDir, 'uploads'),
      LEGACY_SUPABASE_URL: '',
      LEGACY_SUPABASE_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseUrl, child);
    const tracking = await fetch(`${baseUrl}/rest/v1/rpc/lookup_customer_tracking`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_email: 'CUSTOMER@example.com' })
    });
    assert.equal(tracking.status, 200);
    const trackingResult = await tracking.json();
    assert.equal(trackingResult.found, true);
    assert.equal(trackingResult.order.order_no, 'TRACK-1');
    assert.equal(trackingResult.events[0].tracking_no, 'SHIP123');
    assert.deepEqual(trackingResult.shipments, []);
    const openSignup = await fetch(`${baseUrl}/auth/v1/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'supervisor@example.com', password: 'correct-password' })
    });
    assert.equal(openSignup.status, 403);
    assert.deepEqual(await openSignup.json(), { message: '注册链接无效，请联系主管获取最新邀请链接' });

    const signup = await fetch(`${baseUrl}/auth/v1/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'supervisor@example.com', password: 'correct-password', data: { registration_role: 'business', registration_invite: 'business-test-invite' } })
    });
    assert.equal(signup.status, 200);
    const signupSession = await signup.json();
    const authenticatedHeaders = { Authorization: `Bearer ${signupSession.access_token}` };
    const visibleProfiles = await fetch(`${baseUrl}/rest/v1/profiles?select=*`, { headers: authenticatedHeaders });
    assert.deepEqual((await visibleProfiles.json()).map(row => row.email), ['supervisor@example.com']);
    const hiddenInvites = await fetch(`${baseUrl}/rest/v1/app_settings?key=in.(business_invite,follower_invite)&select=*`, { headers: authenticatedHeaders });
    assert.deepEqual(await hiddenInvites.json(), []);
    const deniedImpersonation = await fetch(`${baseUrl}/rest/v1/rpc/impersonate_user`, {
      method: 'POST', headers: { ...authenticatedHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ target_user_id: impersonationTarget.id })
    });
    assert.equal(deniedImpersonation.status, 403);
    const deniedEdit = await fetch(`${baseUrl}/rest/v1/internal_resource_tables?resource_key=eq.logistics`, {
      method: 'PATCH', headers: { ...authenticatedHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: [] })
    });
    assert.equal(deniedEdit.status, 403);
    const followerLogin = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'resource-follower@example.com', password: 'follower-password' })
    });
    const followerSession = await followerLogin.json();
    const followerHeaders = { Authorization: `Bearer ${followerSession.access_token}`, 'Content-Type': 'application/json' };
    const shipRpc=(name,body)=>fetch(baseUrl+'/rest/v1/rpc/'+name,{
      method:'POST',headers:followerHeaders,body:JSON.stringify(body)
    });
    const start='2026-12-06T16:00:00.000Z';
    const transitionShip=(id,date,financials,equipmentTracking)=>shipRpc('transition_order_stage',{
      target_order_id:id,target_current_step:'production',target_next_step:'tracking',target_deadline:'2026-12-09T00:00:00Z',
      target_shipping:{shipping_mode:'domestic_express',forwarder_name:'测试货代',shipped_at:date,blower_tracking_no:equipmentTracking},
      ...(equipmentTracking ? {target_tracking_no:'CARGO-456'} : {}),
      target_shipping_financials:financials
    });
    assert.equal((await transitionShip('ship-required',start)).status,400);
    assert.equal((await transitionShip('ship-required',start,{freight_cost:'10'})).status,400);
    const shipRow=async id=>(await (await fetch(baseUrl+'/rest/v1/orders?id=eq.'+id,{headers:followerHeaders})).json())[0];
    assert.equal((await shipRow('ship-required')).current_step,'production');
    const shippingForm=await (await shipRpc('order_financials',{id:'ship-required',action:'shipping_form'})).json();
    assert.deepEqual(shippingForm.models.map(({label})=>label),[
      '500W 风机','680W 风机','750W 风机','950W 风机','1100W 普通风机','1100W 商用风机','1500W 普通风机','1500W 商用风机',
      '600W 气泵','800W 气泵','1200W 气泵','1800W 气泵'
    ]);
    const group={quantity:2,model:'pump-600',watts:'1',price:'1'};
    const shippingItems=specs=>({freight_cost:'0',equipment:{version:shippingForm.version,items:[{key:shippingForm.rows[0].key,specs}]}});
    assert.equal((await transitionShip('ship-required',start,shippingItems([group,{}]))).status,400);
    const financials=shippingItems([group,{quantity:1,model:'blower-1500-standard'},{quantity:1,model:'blower-1500-commercial'}]);
    assert.equal((await transitionShip('ship-required',start,financials,' PUMP-123 ')).status,200);
    assert.equal((await shipRow('ship-required')).freight_cost,'0');
    assert.equal((await shipRow('ship-required')).blower_tracking_no,'PUMP-123');
    assert.equal((await shipRow('ship-required')).tracking_no,'CARGO-456');
    const editEquipmentTracking=async value=>fetch(baseUrl+'/rest/v1/orders?id=eq.ship-required&deleted_at=is.null&select=id,blower_tracking_no',{
      method:'PATCH',headers:{...followerHeaders,Prefer:'return=representation'},body:JSON.stringify({blower_tracking_no:value})
    });
    const changedEquipmentTracking=await editEquipmentTracking('到港后发（800W）');
    assert.equal(changedEquipmentTracking.status,200);
    assert.deepEqual(await changedEquipmentTracking.json(),[{id:'ship-required',blower_tracking_no:'到港后发（800W）'}]);
    assert.equal((await shipRow('ship-required')).tracking_no,'CARGO-456');
    assert.equal((await editEquipmentTracking(null)).status,200);
    assert.equal((await shipRow('ship-required')).blower_tracking_no,null);
    assert.equal((await transitionShip('ship-before','2026-12-06T15:59:59.000Z')).status,200);
    const batchForm=await (await shipRpc('order_financials',{id:'ship-split',action:'shipping_form'})).json();
    const batches=[{batch_name:'第一批',quantity:1,shipping_mode:'domestic_express',forwarder_name:'测试货代',shipped_at:start,blower_tracking_no:' BATCH-PUMP-1 '},
      {batch_name:'第二批',quantity:1,shipping_mode:'domestic_sea',sea_region:'europe',forwarder_name:'测试货代',shipped_at:'2026-12-08T00:00:00Z'}];
    assert.equal((await shipRpc('start_order_shipments',{target_order_id:'ship-split',batches})).status,400);
    assert.equal((await shipRow('ship-split')).current_step,'production');
    assert.deepEqual(await (await fetch(baseUrl+'/rest/v1/order_shipments?order_id=eq.ship-split',{headers:followerHeaders})).json(),[]);
    assert.equal((await shipRpc('start_order_shipments',{target_order_id:'ship-split',batches,
      financials:{freight_cost:'120',equipment:{version:batchForm.version,items:[{key:batchForm.rows[0].key,specs:[{quantity:1,model:'pump-600'}]}]}}})).status,200);
    assert.equal((await shipRow('ship-split')).current_step,'batch_shipping');
    const savedBatches=await (await fetch(baseUrl+'/rest/v1/order_shipments?order_id=eq.ship-split',{headers:followerHeaders})).json();
    assert.deepEqual(savedBatches.map(row=>row.blower_tracking_no).sort(),['BATCH-PUMP-1',null]);
    const backfilled=await (await fetch(baseUrl+'/rest/v1/orders?id=eq.backfill-factory-number',{headers:followerHeaders})).json();
    const factoryNumber=backfilled[0].factory_order_no;
    assert.match(factoryNumber,/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{4}$/);
    const workbookResponse=await fetch(baseUrl+'/storage/v1/factory-workbook',{
      method:'POST',headers:followerHeaders,body:JSON.stringify({order_ids:['backfill-factory-number']})
    });
    assert.equal(workbookResponse.status,200);
    const factoryWorkbook=new ExcelJS.Workbook();
    await factoryWorkbook.xlsx.load(Buffer.from(await workbookResponse.arrayBuffer()));
    const factorySheet=factoryWorkbook.getWorksheet('工厂下单');
    assert.deepEqual(['J1','J2','J3'].map(cell=>factorySheet.getCell(cell).value),['做工','车缝+高温','车缝']);
    assert.equal(factorySheet.getCell('A1').value,'工厂单号');
    assert.equal(factorySheet.getCell('A2').value,factoryNumber);
    assert.equal(factorySheet.getCell('A3').value,factoryNumber);
    const access = await fetch(`${baseUrl}/rest/v1/rpc/internal_resource_permissions`, { method: 'POST', headers: followerHeaders, body: '{}' });
    assert.equal(access.status, 200);
    assert.equal((await access.json()).can_edit, true);
    const saved = await fetch(`${baseUrl}/rest/v1/internal_resource_tables?resource_key=eq.logistics`, {
      method: 'PATCH', headers: followerHeaders, body: JSON.stringify({ rows: [['跟单更新']] })
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json())[0].rows, [['跟单更新']]);

    const supervisorLogin = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: '505863160@qq.com', password: 'supervisor-password' })
    });
    const supervisorSession = await supervisorLogin.json();
    const ai = '/rest/v1/ai';
    const supervisorHeaders = { Authorization: `Bearer ${supervisorSession.access_token}` };
    const post = (name, headers, body) => fetch(baseUrl+'/rest/v1/rpc/'+name,{
      method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const financeCredentials={email:'finance-test@example.com',password:'test-finance-password'};
    assert.equal((await post('create_finance_account',authenticatedHeaders,financeCredentials)).status,403);
    const financeCreated=await post('create_finance_account',supervisorHeaders,financeCredentials);
    assert.equal(financeCreated.status,200);
    assert.equal((await financeCreated.json()).role,'finance');
    assert.equal((await post('create_finance_account',supervisorHeaders,financeCredentials)).status,409);
    const financeLogin=await fetch(baseUrl+'/auth/v1/token?grant_type=password',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(financeCredentials)
    });
    assert.equal(financeLogin.status,200);
    const financeSession=await financeLogin.json();
    assert.equal(financeSession.user.role,'finance');
    const financeHeaders={Authorization:'Bearer '+financeSession.access_token};
    assert.equal((await post('finance_orders',supervisorHeaders,{action:'list'})).status,403);
    const financeHome=await (await post('home_core',financeHeaders,{})).json();
    assert.deepEqual(financeHome,{profile:{id:financeSession.user.id,role:'finance'},orders:[],profiles:[],partners:[]});
    for(const name of ['weekly_report','customer_directory','home_relations','home_bootstrap','list_visible_orders','user_notifications','order_issues','transition_order_stage']){
      assert.equal((await post(name,financeHeaders,{})).status,403,name);
    }
    for(const path of ['/rest/v1/orders','/rest/v1/order_images','/rest/v1/internal_resource_tables','/rest/v1/profiles']){
      assert.equal((await fetch(baseUrl+path,{headers:financeHeaders})).status,403,path);
    }
    const financeList=async (query,supplier,filters={})=>(await post('finance_orders',financeHeaders,{action:'list',query,supplier,...filters})).json();
    assert.deepEqual((await financeList('OLD-FIN-')).orders,[]);
    assert.deepEqual((await financeList('TRACK-')).orders.map(order=>order.order_date),['2026-11-15','2026-11-15']);
    assert.equal((await post('finance_orders',financeHeaders,{action:'save',id:'finance-before-cutoff',product_cost:'20'})).status,404);
    assert.equal((await fetch(baseUrl+'/storage/v1/object/sign/order-images/finance-before-cutoff/product-image-old.png',{
      method:'POST',headers:financeHeaders,body:'{}'
    })).status,404);
    assert.equal((await post('finance_orders',financeHeaders,{action:'list',date_from:'2026-12-01',date_to:'2026-11-30'})).status,400);
    const shippedFinance=(await financeList('SHIP-NEW')).orders[0];
    assert.equal(shippedFinance.freight_cost,'0');
    assert.deepEqual(shippedFinance.products[0].equipment.map(({model_label,quantity,watts})=>[model_label,quantity,watts]),
      [['600W 气泵',2,'600'],['1500W 普通风机',1,'1500'],['1500W 商用风机',1,'1500']]);
    const shippedSave=await post('finance_orders',financeHeaders,{action:'save',id:shippedFinance.id,product_cost:'250.50'});
    assert.deepEqual(await shippedSave.json(),{product_cost:'250.5',blower_cost:'3980',total_cost:'4230.5'});
    const expectedProduct={product_name:'滑梯',size:'4m\n5m',quantity:2,requirements:'蓝色',blower:'包风机',factory_name:'工厂一',
      supplier:'工厂一',blower_count:2,blower_count_incomplete:false,equipment_excluded:false,
      equipment:[{product_name:'滑梯',type:'风机',quantity:null,watts:null}],
      image_urls:['https://example.test/slide-front.png','https://example.test/slide-back.png'],
      image_paths:['finance-order/product-image-selected.png','finance-order/product-image-extra.png']};
    const [{product_cost_rows:singleCosts,...single}] = (await financeList('FIN-')).orders;
    assert.equal(singleCosts.length,1);
    assert.deepEqual(singleCosts[0].costs,{product_cost:null,blower_cost:null});
    assert.match(single.factory_order_no,/^[A-Z0-9]{4}$/);
    assert.deepEqual(single,{id:'finance-order',order_no:'FIN-1',factory_order_no:single.factory_order_no,order_date:'2026-12-01',freight_cost:'10',
      suppliers:['工厂一'],blower_count:2,blower_count_incomplete:false,
      equipment:[{product_name:'滑梯',type:'风机',quantity:null,watts:null}],products:[expectedProduct],
      costs:{product_cost:null,blower_cost:null},total_cost:null,uses_product_costs:false});
    const multi=(await financeList('MULTI-1')).orders[0];
    assert.equal(multi.order_date,'2026-11-15');
    assert.deepEqual(multi.suppliers,['工厂二','工厂一']);
    assert.equal(multi.products[1].factory_name,'工厂二');
    assert.deepEqual(multi.products.map(product=>product.supplier),['工厂一','工厂二','工厂二',null]);
    assert.deepEqual(multi.products.map(product=>product.equipment.map(item=>item.type)),[['风机'],['气泵'],['风机'],[]]);
    assert.equal(multi.blower_count,5);
    assert.equal(multi.blower_count_incomplete,true);
    const saveLine=(product_key,product_cost,blower_cost)=>post('finance_orders',financeHeaders,{
      action:'save',id:multi.id,product_key,product_cost,blower_cost
    });
    assert.equal((await saveLine('stale','12','0')).status,409);
    const [first,second]=multi.product_cost_rows;
    const distinctSaves=await Promise.all([saveLine(first.key,'11.75','5'),saveLine(second.key,'70','0')]);
    assert.deepEqual(distinctSaves.map(response=>response.status),[200,200]);
    assert.deepEqual((await financeList('MULTI-1')).orders[0].product_cost_rows.slice(0,2),[
      {key:first.key,costs:{product_cost:'11.75',blower_cost:null}},
      {key:second.key,costs:{product_cost:'70',blower_cost:null}}
    ]);
    assert.equal((await financeList('MULTI-1','工厂二',{month:'2026-11',cost_status:'unfilled'})).total,1);
    assert.equal((await financeList('MULTI-1','工厂二',{month:'2026-11',cost_status:'filled'})).total,0);
    for(const line of multi.product_cost_rows.slice(2)) assert.equal((await saveLine(line.key,'0')).status,200);
    const filled=await financeList('MULTI-1','工厂二',{date_from:'2026-11-01',date_to:'2026-11-15',cost_status:'filled'});
    assert.equal(filled.total,1);
    assert.deepEqual(filled.month_options,['2026-12','2026-11']);
    assert.equal((await financeList('MULTI-1','工厂二',{month:'2026-12',cost_status:'filled'})).total,0);
    assert.equal((await financeList('MULTI-1','工厂二',{date_from:'2026-11-16',date_to:'2026-11-30',cost_status:'filled'})).total,0);
    const legacy=(await financeList('LEGACY-1')).orders[0];
    assert.deepEqual(legacy.suppliers,['工厂一','工厂二']);
    assert.equal(legacy.blower_count,0);
    assert.equal(legacy.blower_count_incomplete,false);
    const supplierFilter=await financeList('','工厂二');
    assert.equal(supplierFilter.total,2);
    assert.deepEqual(new Set(supplierFilter.orders.map(order=>order.order_no)),new Set(['MULTI-1','LEGACY-1']));
    assert.deepEqual(new Set(supplierFilter.supplier_options),new Set(['工厂一','工厂二']));
    assert.deepEqual((await financeList('滑道','工厂二')).orders.map(order=>order.order_no),['MULTI-1']);
    assert.equal((await financeList('滑梯','工厂二')).total,0);
    assert.equal((await financeList('TRACK-')).orders.length,2);
    const financeSave=(product_cost,blower_cost)=>post('finance_orders',financeHeaders,{
      action:'save',id:'finance-order',product_cost,blower_cost
    });
    assert.equal((await financeSave('-1','10')).status,400);
    assert.deepEqual(await (await financeSave('325.50','0')).json(),{product_cost:'325.5',blower_cost:null,total_cost:null});
    assert.deepEqual(await (await financeSave('320','18.25')).json(),{product_cost:'320',blower_cost:null,total_cost:null});
    assert.deepEqual((await financeList('滑梯')).orders[0].costs,{product_cost:'320',blower_cost:null});
    const original=await (await fetch(baseUrl+'/rest/v1/orders?id=eq.finance-order',{headers:supervisorHeaders})).json();
    assert.equal(original[0].customer_info,'private@example.com');
    assert.equal(original[0].product_cost,undefined);
    const sign=path=>fetch(baseUrl+'/storage/v1/object/sign/order-images/finance-order/'+path,{
      method:'POST',headers:{...financeHeaders,'Content-Type':'application/json'},body:'{}'
    });
    assert.equal((await sign('product-image-selected.png')).status,200);
    assert.equal((await sign('product-image-extra.png')).status,200);
    assert.equal((await sign('product-image-orphan.png')).status,404);
    assert.equal((await sign('delivery-proof-test.png')).status,404);
    const request = (path, options) => fetch(baseUrl + path, options);
    const removePending = (action, token) => request('/rest/v1/rpc/'+action,{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({target_order_id:'shopify-pending-delete'})
    });
    assert.equal((await removePending('soft_delete_order',followerSession.access_token)).status,403);
    assert.equal((await removePending('soft_delete_order',supervisorSession.access_token)).status,200);
    const readPending = async token => (await request('/rest/v1/orders?id=eq.shopify-pending-delete',{headers:{Authorization:'Bearer '+token}})).json();
    assert.deepEqual(await readPending(followerSession.access_token),[]);
    assert.ok((await readPending(supervisorSession.access_token))[0].deleted_at);
    const recycleStore=new TencentDataStore(join(dataDir,'test.sqlite'));
    try {
      assert.equal(recycleStore.shopifyOrderNeedsRefresh('#TEST-DELETE','gid://shopify/Order/12345',true),false);
      assert.equal(recycleStore.importShopifyOrder({id:'gid://shopify/Order/12345',order_no:'#TEST-DELETE'}),null);
    } finally { recycleStore.db.close(); }
    assert.equal((await removePending('restore_deleted_order',supervisorSession.access_token)).status,200);
    assert.equal((await readPending(followerSession.access_token)).length,1);
    assert.equal((await removePending('soft_delete_order',supervisorSession.access_token)).status,200);
    assert.equal((await removePending('permanently_delete_order',supervisorSession.access_token)).status,200);
    const checkStore=new TencentDataStore(join(dataDir,'test.sqlite'));
    try {
      assert.equal(checkStore.shopifyOrderNeedsRefresh('#TEST-DELETE','gid://shopify/Order/12345',true),false);
      assert.equal(checkStore.importShopifyOrder({id:'gid://shopify/Order/12345',order_no:'#TEST-DELETE'}),null);
    } finally { checkStore.db.close(); }
    const createFollowerOrder = (order_no, extra = {}) => request('/rest/v1/rpc/create_follower_order', {
      method: 'POST', headers: followerHeaders, body: JSON.stringify({
        order_no, workmanship:'车缝+高温', blower:'包风机', order_date: '2025-01-01', product_name: '水上滑梯', quantity: 1,
        customer_info: 'Ada\n1 Main St, Austin, TX 78701\nada@example.com\n+1 5551234567',
        factory_name: 'Factory A', factory_names: ['Factory A', 'Factory B'], ...extra
      })
    });
    for(const blower of [undefined,'','包含','不包含','其他']){
      assert.equal((await createFollowerOrder('DIRECT-INVALID',{blower})).status,400);
    }
    for(const workmanship of [undefined,'','其他']){
      assert.equal((await createFollowerOrder('DIRECT-INVALID',{workmanship})).status,400);
    }
    const direct = await createFollowerOrder('DIRECT-FACTORY');
    assert.equal(direct.status, 200);
    const pending = await direct.json();
    assert.equal(pending.current_step, 'business_placed');
    assert.equal((await createFollowerOrder('DIRECT-FACTORY')).status, 409);
    const factoryRows = async () => (await request('/rest/v1/order_factories?order_id=eq.'+pending.id, {headers:followerHeaders})).json();
    assert.deepEqual((await factoryRows()).map(row => row.started_at), [null, null]);
    const confirmFactory = () => request('/rest/v1/rpc/transition_order_stage', {
      method: 'POST', headers: followerHeaders, body: JSON.stringify({
        target_order_id: pending.id, target_current_step: 'business_placed', target_next_step: 'production', target_deadline: '2025-01-11T00:00:00Z'
      })
    });
    const confirmed = await confirmFactory();
    assert.equal(confirmed.status, 200);
    const factoryStart = await confirmed.json();
    assert.deepEqual((await factoryRows()).map(row => row.started_at), [factoryStart.started_at, factoryStart.started_at]);
    assert.equal((await confirmFactory()).status, 409);
    const directEvents = await (await request('/rest/v1/order_events?order_id=eq.'+pending.id, {headers:followerHeaders})).json();
    assert.deepEqual(directEvents.filter(row => !row.completed_at).map(row => row.step_key), ['production']);
    const stockOrder = await createFollowerOrder('DIRECT-STOCK', { inventory_mode: 'stock', factory_name: null, factory_names: [] });
    assert.equal(stockOrder.status, 200);
    assert.equal((await stockOrder.json()).current_step, 'shipping_selection');

    const handoff = await request('/rest/v1/rpc/transition_order_stage', {
      method:'POST',headers:{...supervisorHeaders,'Content-Type':'application/json'},
      body:JSON.stringify({target_order_id:'factory-handoff',target_next_step:'production',target_deadline:'2025-01-11T00:00:00Z'})
    });
    assert.equal(handoff.status,200);
    const transition=await handoff.json();
    const expectedDate = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit'})
      .format(new Date(transition.started_at));
    assert.equal(transition.order_date,expectedDate);
    assert.equal(Date.parse(transition.deadline_at)-Date.parse(transition.started_at),10*86400000);
    const savedHandoff = await (await request('/rest/v1/orders?id=eq.factory-handoff',{headers:supervisorHeaders})).json();
    assert.equal(savedHandoff[0].order_date,expectedDate);
    assert.equal(savedHandoff[0].step_started_at,transition.started_at);
    assert.equal((await request(ai+'/datasets')).status, 401);
    assert.equal((await request(ai+'/datasets', { headers: supervisorHeaders })).status, 401);
    const issued = await request(ai+'/keys', { method: 'POST', headers: supervisorHeaders });
    assert.equal(issued.status, 201);
    const key = await issued.json();
    const aiHeaders = { Authorization: `Bearer ${key.key}` };
    assert.equal((await request(ai+'/keys', { headers: aiHeaders })).status, 401);
    assert.equal((await request('/rest/v1/orders', { headers: aiHeaders })).status, 401);
    assert.equal((await request(ai+'/orders', { method: 'POST', headers: aiHeaders })).status, 405);
    assert.equal((await request(ai+'/app_settings', { headers: aiHeaders })).status, 404);
    assert.equal((await request(ai+'/orders?limit=0', { headers: aiHeaders })).status, 400);
    const firstPage = await (await request(ai+'/orders?limit=1', { headers: aiHeaders })).json();
    assert.equal(firstPage.data.length, 1);
    assert.ok(firstPage.next_cursor);
      const secondPage = await (await request(ai+'/orders?limit=1&cursor='+encodeURIComponent(firstPage.next_cursor), { headers: aiHeaders })).json();
      assert.notEqual(secondPage.data[0].id, firstPage.data[0].id);
    const listed = await (await request(ai+'/keys', { headers: supervisorHeaders })).json();
    assert.equal(listed.keys[0].key_id, key.key_id);
    assert.equal(listed.keys[0].key, undefined);
    assert.equal((await request(ai+'/keys/'+key.key_id, { method: 'DELETE', headers: supervisorHeaders })).status, 204);
    assert.equal((await request(ai+'/orders', { headers: aiHeaders })).status, 401);
    const impersonation = await fetch(`${baseUrl}/rest/v1/rpc/impersonate_user`, {
      method: 'POST', headers: { Authorization: `Bearer ${supervisorSession.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ target_user_id: impersonationTarget.id })
    });
    assert.equal(impersonation.status, 200);
    const impersonatedSession = await impersonation.json();
    assert.equal(impersonatedSession.user.email, 'target@example.com');
    assert.equal(impersonatedSession.impersonated_by.email, '505863160@qq.com');

    const rejected = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'supervisor@example.com', password: 'wrong-password' })
    });
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), { message: '邮箱或密码错误' });

    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
    assert.equal(child.exitCode, null);

    const accepted = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'supervisor@example.com', password: 'correct-password' })
    });
    assert.equal(accepted.status, 200);
    const acceptedSession = await accepted.json();
    assert.ok(acceptedSession.access_token);
    assert.equal(accepted.headers.get('x-content-type-options'), 'nosniff');

    const trialLogin = (address, email = 'test-throttle@example.com') => request('/auth/v1/token?grant_type=password', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cargo-Client-IP': address },
      body: JSON.stringify({ email, password: 'wrong-password' })
    });
    for (let n = 0; n < 8; n++) assert.equal((await trialLogin('192.0.2.10')).status, 400);
    const accountLimited = await trialLogin('192.0.2.11', 'TEST-THROTTLE@example.com');
    assert.equal(accountLimited.status, 429);
    assert.ok(Number(accountLimited.headers.get('retry-after')) > 0);
    assert.equal((await trialLogin('192.0.2.10', 'other-test@example.com')).status, 400);

    const trackingRequest = (body, address = '192.0.2.20') => request('/rest/v1/rpc/lookup_customer_tracking', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cargo-Client-IP': address }, body
    });
    assert.equal((await trackingRequest('{')).status, 400);
    assert.equal((await trackingRequest(JSON.stringify({ p_email: 'x'.repeat(4096) }))).status, 413);
    for (let n = 2; n < 120; n++) assert.equal((await trackingRequest('{}')).status, 200);
    assert.equal((await trackingRequest('{}')).status, 429);
    assert.equal((await trackingRequest('{}', '192.0.2.21')).status, 200);

    const refreshed = await request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: acceptedSession.refresh_token })
    });
    assert.equal(refreshed.status, 200);

    const retiredFeature = await fetch(`${baseUrl}/rest/v1/rpc/ticket_bootstrap`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${supervisorSession.access_token}`, 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(retiredFeature.status, 404);

    const home = await fetch(`${baseUrl}/rest/v1/rpc/home_core`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${acceptedSession.access_token}`, 'Content-Type': 'application/json' },
      body: '{}'
    });
    const homeBody = await home.json();
    assert.equal(home.status, 200);
    assert.equal(Object.hasOwn(homeBody, 'ticket_badge_count'), false);
    assert.equal(Object.hasOwn(homeBody, 'ticket_notifications'), false);
  } finally {
    child.kill();
    await new Promise(resolveExit => child.once('exit', resolveExit));
    rmSync(dataDir, { recursive: true, force: true });
  }
});
