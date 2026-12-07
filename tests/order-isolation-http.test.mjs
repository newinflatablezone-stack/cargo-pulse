import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import {TencentDataStore} from '../server/tencent-data-core.mjs';

test('真实 HTTP：业务员互相不可见，图片链接绑定登录人，转交及退出后立即拒绝旧访问',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'cargo-wall-http-'));
 const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;socket.close();await once(socket,'close');
 const db=join(directory,'data.sqlite'),uploads=join(directory,'uploads'),store=new TencentDataStore(db);
 const a=store.upsertAccount({email:'sales@inflatable-zone.com',password:'password-a',role:'business'}),b=store.upsertAccount({email:'sherry@inflatable-zone.com',password:'password-b',role:'business'});
 const sessionA=store.issueSession(a),sessionB=store.issueSession(b);
 for(const user of [a,b]){
  const id=user===a?'a':'b';store.put('orders',{id,business_id:user.id,current_step:'production',order_no:id});
  store.put('order_images',{id,order_id:id,object_path:id+'/delivery-proof-test.png'});
  store.put('order_events',{id,order_id:id,step_key:'production',note:'tracking:'+id,completed_at:null});
  mkdirSync(join(uploads,id),{recursive:true});writeFileSync(join(uploads,id,'delivery-proof-test.png'),'private-image-'+id);
 }
 const child=spawn(process.execPath,[resolve('server/tencent-data-server.mjs')],{env:{...process.env,PORT:String(port),CARGO_PULSE_DATA_DIR:directory,CARGO_PULSE_DB:db,CARGO_PULSE_ORDER_UPLOADS:uploads,LEGACY_SUPABASE_URL:'',LEGACY_SUPABASE_KEY:''},stdio:'ignore'});
 const base='http://127.0.0.1:'+port;
 const headers=session=>({Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'});
 const rpc=(name,session,body={})=>fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers:headers(session),body:JSON.stringify(body)});
 try{
  let ready=false;
  for(let i=0;i<50;i++){try{const r=await fetch(base+'/health');if(r.ok){assert.deepEqual(await r.json(),{ok:true});ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,50));}
  assert.ok(ready,'server started');
  for(const [session,id,foreign] of [[sessionA,'a','b'],[sessionB,'b','a']]){
   for(const route of ['home_core','home_bootstrap','list_visible_orders']){const response=await rpc(route,session);assert.equal(response.status,200);const data=await response.json();assert.deepEqual((Array.isArray(data)?data:data.orders).map(row=>row.id),[id]);}
   const relations=await rpc('home_relations',session).then(r=>r.json());assert.deepEqual(relations.images.map(row=>row.order_id),[id]);assert.deepEqual(relations.active_events.map(row=>row.order_id),[id]);
   const guessed=await fetch(base+'/rest/v1/orders?id=eq.'+foreign+'&select=customer_info,order_no',{headers:headers(session)});assert.deepEqual(await guessed.json(),[]);
   const issue=await rpc('order_issues',session,{action:'order',order_id:foreign});assert.equal(issue.status,404);
   const forbidden=await fetch(base+'/storage/v1/object/sign/order-images/'+foreign+'/delivery-proof-test.png',{method:'POST',headers:headers(session),body:'{}'});assert.equal(forbidden.status,404);
  }
  const signing=await fetch(base+'/storage/v1/object/sign/order-images/a/delivery-proof-test.png',{method:'POST',headers:headers(sessionA),body:'{}'});assert.equal(signing.status,200);
  const signed=base+'/storage/v1'+(await signing.json()).signedURL,cookie=signing.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(signed)).status,404);
  assert.equal((await fetch(signed,{headers:headers(sessionB)})).status,404);
  const image=await fetch(signed,{headers:{Cookie:cookie}});assert.equal(image.status,200);assert.equal(await image.text(),'private-image-a');assert.equal(image.headers.get('cache-control'),'private, no-store');
  assert.equal(image.headers.get('content-type'),'image/png');
  assert.equal(image.headers.get('x-content-type-options'),'nosniff');
  assert.match(image.headers.get('content-security-policy'), /sandbox/);
  const png=await sharp({create:{width:2,height:2,channels:3,background:'#358140'}}).png().toBuffer();
  for(const filename of ['product-image-clipboard','product-image-mislabeled.jpg']){
    const object_path='a/'+filename;
    const uploaded=await fetch(base+'/storage/v1/object/order-images/'+object_path,{
      method:'POST',headers:{...headers(sessionA),'Content-Type':'application/octet-stream'},body:png
    });
    assert.equal(uploaded.status,200);
    assert.equal((await fetch(base+'/rest/v1/order_images',{
      method:'POST',headers:headers(sessionA),body:JSON.stringify({order_id:'a',object_path})
    })).status,200);
    const sign=await fetch(base+'/storage/v1/object/sign/order-images/'+object_path,{method:'POST',headers:headers(sessionA),body:'{}'});
    assert.equal(sign.status,200);
    const productUrl=base+'/storage/v1'+(await sign.json()).signedURL;
    const product=await fetch(productUrl,{headers:{Cookie:cookie}});
    assert.equal(product.status,200);
    assert.equal(product.headers.get('content-type'),'image/png');
    assert.equal(product.headers.get('content-disposition'),null);
    assert.deepEqual(Buffer.from(await product.arrayBuffer()),png);
    assert.equal((await fetch(productUrl,{headers:headers(sessionB)})).status,404);
    store.remove('order_images',store.all('order_images').filter(row=>row.object_path===object_path).map(row=>row.id));
  }
  const productPath='a/product-image-export.webp';
  store.put('order_images',{id:'export-1',order_id:'a',object_path:productPath});
  writeFileSync(join(uploads,productPath),'product-preview');
  const follower=store.issueSession(store.upsertAccount({email:'export@example.com',role:'follower'}));
  const share=session=>fetch(base+'/storage/v1/factory-export-links',{method:'POST',headers:headers(session),body:JSON.stringify({order_id:'a'})});
  assert.equal((await share(sessionA)).status,403);
  const issued=await share(follower);
  assert.equal(issued.status,200);
  const {images}=await issued.json();
  assert.deepEqual(images.map(row=>row.object_path),[productPath]);
  const shared=new URL(images[0].url,base);
  const remaining=Number(shared.searchParams.get('expires'))-Math.floor(Date.now()/1000);
  assert.ok(remaining>=30*86400-5&&remaining<=30*86400);
  const publicImage=await fetch(shared);
  assert.equal(publicImage.status,200);
  assert.equal(publicImage.headers.get('content-type'),'image/webp');
  assert.equal(publicImage.headers.get('x-robots-tag'),'noindex, nofollow, noarchive');
  assert.equal(await publicImage.text(),'product-preview');
  const makePreview=async (format,background)=>sharp({create:{width:200,height:100,channels:3,background}}).toFormat(format).toBuffer();
  const paths=['a/product-image-wide.png','a/product-image-second.webp','a/product-image-missing.png'];
  for(const [index,object_path] of paths.entries())store.put('order_images',{id:'factory-workbook-'+index,order_id:'a',object_path});
  writeFileSync(join(uploads,paths[0]),await makePreview('png','#287653'));
  writeFileSync(join(uploads,paths[1]),await makePreview('webp','#346dae'));
  const order=store.all('orders').find(row=>row.id==='a');
  store.put('orders',{...order,order_date:'2026-11-28',products:[
    {product_name:'双图产品',quantity:1,image_paths:paths.slice(0,2)},
    {product_name:'缺图产品',quantity:2,image_paths:[paths[2],productPath]}
  ]});
  const workbookRequest=session=>fetch(base+'/storage/v1/factory-workbook',{method:'POST',headers:headers(session),body:JSON.stringify({order_ids:['a']})});
  assert.equal((await workbookRequest(sessionA)).status,403);
  const exportResponse=await workbookRequest(follower);
  assert.equal(exportResponse.status,200);
  assert.equal(exportResponse.headers.get('x-factory-image-failures'),'2');
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(await exportResponse.arrayBuffer());
  const orderSheet=workbook.getWorksheet('工厂下单'),imageSheet=workbook.getWorksheet('图片明细');
  assert.equal(orderSheet.getImages().length,2);
  assert.equal(imageSheet.getImages().length,2);
  assert.equal(orderSheet.getCell('D3').value,'2 张图片未嵌入，原因见「图片明细」');
  assert.equal(imageSheet.getCell('F4').value,'原上传图片已不可用');
  assert.equal(imageSheet.getCell('F5').value,'图片无法读取或转换');
  for(const cell of ['E2','E3']){
    const link=new URL(imageSheet.getCell(cell).value.hyperlink);
    assert.ok(Number(link.searchParams.get('expires'))-Math.floor(Date.now()/1000)>=30*86400-5);
    const imageResponse=await fetch(new URL(link.pathname+link.search,base));
    assert.equal(imageResponse.status,200);
  }
  const proofAttempt=new URL(shared);
  proofAttempt.pathname=proofAttempt.pathname.replace('product-image-export.webp','delivery-proof-test.png');
  assert.equal((await fetch(proofAttempt)).status,404);
  const invalid=new URL(shared);
  invalid.searchParams.set('expires',String(Date.now()));
  assert.equal((await fetch(invalid)).status,404);
  store.put('orders',{...store.all('orders').find(row=>row.id==='a'),products:[{image_paths:[]}]});
  assert.equal((await fetch(shared)).status,404);
  const loginB=await fetch(base+'/auth/v1/token?grant_type=password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:b.email,password:'password-b'})});assert.equal(loginB.status,200);
  const cookieB=loginB.headers.get('set-cookie').split(';')[0];assert.equal((await fetch(signed,{headers:{Cookie:cookieB}})).status,404);
  const businessSession=await loginB.json();
  const draftRequest=(action,values={})=>rpc('salesperson_order',businessSession,{action,...values});
  const draftOrder=await (await draftRequest('draft')).json();
  const draftPath=`${draftOrder.id}/product-image-draft-${b.id}--sample.png`;
  const objectUrl=base+'/storage/v1/object/order-images/'+draftPath;
  const otherWrite=await fetch(objectUrl,{method:'POST',headers:{...headers(sessionA),'Content-Type':'image/png'},body:'wrong owner'});
  assert.equal(otherWrite.status,403);
  const ownWrite=await fetch(objectUrl,{method:'POST',headers:{...headers(businessSession),'Content-Type':'image/png'},body:await makePreview('png','#287653')});
  assert.equal(ownWrite.status,200);
  const registered=await fetch(base+'/rest/v1/order_images',{method:'POST',headers:headers(businessSession),body:JSON.stringify({order_id:draftOrder.id,object_path:draftPath})});
  assert.equal(registered.status,200);
  assert.equal((await draftRequest('save_draft',{id:draftOrder.id,products:[{image_paths:[draftPath]}]})).status,200);
  const restored=await (await draftRequest('get_draft',{id:draftOrder.id})).json();
  assert.deepEqual(restored.draft.products[0].image_paths,[draftPath]);
  const signDraft=session=>fetch(base+'/storage/v1/object/sign/order-images/'+draftPath,{method:'POST',headers:headers(session),body:'{}'});
  assert.equal((await signDraft(sessionA)).status,404);
  const signedDraft=await (await signDraft(businessSession)).json();
  const draftImage=await fetch(base+'/storage/v1'+signedDraft.signedURL,{headers:{Cookie:cookieB}});
  assert.equal(draftImage.status,200);
  assert.equal(draftImage.headers.get('content-type'),'image/png');
  // A signed link is re-authorized against the live ownership record on every read.
  store.put('orders',{...store.all('orders').find(row=>row.id==='a'),business_id:b.id});
  assert.equal((await fetch(signed,{headers:{Cookie:cookie}})).status,404);
  assert.deepEqual((await rpc('home_core',sessionA).then(r=>r.json())).orders,[]);
  const logout=await fetch(base+'/auth/v1/logout',{method:'POST',headers:headers(sessionA),body:JSON.stringify({refresh_token:sessionA.refresh_token})});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
  assert.equal((await rpc('home_core',sessionA)).status,401);
  assert.equal(store.session(sessionA.refresh_token,'refresh'),null);
 }finally{
  const ended=once(child,'exit');child.kill();await ended;store.db.close();rmSync(directory,{recursive:true,force:true});
 }
});
