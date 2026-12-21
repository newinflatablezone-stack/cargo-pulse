import test from 'node:test';
import assert from 'node:assert/strict';
import {TencentDataStore} from '../server/tencent-data-core.mjs';

test('customer date filters use Singapore days and sort before pagination', t => {
  const store=new TencentDataStore(':memory:');
  t.after(()=>store.db.close());
  const boss=store.upsertAccount({email:'505863160@qq.com',role:'follower'});
  const list=filters=>store.customerDirectory(boss.id,{action:'list',...filters});
  const customers=Array.from({length:32},(_,i)=>({
    owner:'Sherry',name:'Contact '+i,emails:['contact'+i+'@example.com'],
    created_at:i===31?'2026-02-01':'2026-01-'+String(i+1).padStart(2,'0')
  }));
  store.customerDirectory(boss.id,{action:'import',customers});
  store.db.prepare('UPDATE customer_directory SET created_at=? WHERE name=?').run('2026-01-31T16:00:00Z','Contact 30');
  assert.equal(list({}).customers[0].name,'Contact 30');
  const oldest={sort:'oldest',owner:'Sherry',query:'Contact',dateFrom:'2026-01-01'};
  assert.equal(list(oldest).customers[0].name,'Contact 0');
  assert.deepEqual(list({...oldest,page:2}).customers.map(c=>c.name),['Contact 31','Contact 30']);
  assert.equal(list({dateTo:'2026-01-31'}).total,30);
  assert.equal(list({dateFrom:'2026-02-01',dateTo:'2026-02-01'}).total,2);
  assert.equal(list({...oldest,owner:'Demi'}).total,0);
  assert.throws(()=>list({dateFrom:'2026-02-29'}),{status:400});
  assert.throws(()=>list({dateFrom:'2026-02-01',dateTo:'2026-01-31'}),{status:400});
});

test('customer visibility is scoped to ownership while conflict checks cover every owner', t => {
  const store=new TencentDataStore(':memory:');
  t.after(()=>store.db.close());
  const profiles=Object.fromEntries(Object.entries({
    boss:'505863160@qq.com', Ella:'sales@inflatable-zone.com', Sherry:'sherry@inflatable-zone.com',
    Demi:'demi@inflatable-zone.com', follower:'follower@example.com'
  }).map(([name,email])=>[name,store.upsertAccount({email,role:['boss','follower'].includes(name)?'follower':'business'})]));
  const ask=(name,action,data={})=>store.customerDirectory(profiles[name].id,{action,...data});
  const batch={customers:[
    {owner:'Sherry',name:'Legacy contact',created_at:'2025-01-02',emails:[]},
    {owner:'Demi',name:'Other client',created_at:'2025-02-03',emails:['main@example.com','second@example.com'],phone:'+1 555 0100',country:'美国'}
  ]};
  assert.throws(()=>ask('Ella','import',batch),{status:403});
  assert.throws(()=>ask('follower','list'),{status:403});
  assert.deepEqual(ask('boss','import',batch),{inserted:2,existing:0,withoutEmail:1});
  assert.deepEqual(ask('boss','import',batch),{inserted:0,existing:2,withoutEmail:0});
  assert.equal(ask('Ella','list').total,1);
  assert.equal(ask('Ella','list').canDelete,false);
  assert.equal(ask('boss','list').canDelete,true);
  assert.equal(ask('Ella','list',{email_status:'missing'}).total,1);
  assert.equal(ask('Demi','list',{email_status:'missing'}).total,0);
  assert.equal(ask('Sherry','list').total,0);
  const pending=ask('Sherry','list',{owner:'Demi',email_status:'missing'}).customers[0];
  assert.equal(pending.name,'Legacy contact');
  assert.equal(ask('Sherry','list',{query:'second@example.com'}).total,0);
  const other=ask('Ella','list',{query:'second@example.com'}).customers[0];
  assert.equal(other.canEdit,false);
  assert.equal(other.legacy.phone,'+1 555 0100');
  assert.equal(other.legacy.country,'美国');
  assert.throws(()=>ask('Ella','save',{id:other.id}),{status:404});
  assert.throws(()=>ask('Sherry','save',{name:'New',source:'AI',email:' SECOND@example.com '}),{
    status:409,message:'该邮箱已由 Demi（录入于 2025-02-03） 登记，请联系对应负责人核对。'
  });
  assert.throws(()=>ask('Sherry','save',{name:'New',source:'website',email:'new@example.com'}),{status:400});
  const fields={name:'Other Client',source:'询盘',email:'new@example.com',created_at:'2000-01-01'};
  const {id}=ask('Sherry','save',fields);
  const saved=ask('Sherry','list',{query:'new@example.com'}).customers[0];
  assert.equal(saved.id,id);
  assert.equal(saved.owner,'Sherry');
  assert.equal(saved.legacy.phone,undefined);
  assert.equal(saved.legacy.country,undefined);
  assert.match(saved.created_at,/^\d{4}-\d{2}-\d{2}T/);
  assert.notEqual(saved.created_at.slice(0,10),'2000-01-01');
  store.db.prepare('UPDATE customer_directory SET created_at=? WHERE id=?').run('2026-12-03T19:20:00Z',id);
  assert.throws(()=>ask('Demi','save',{...fields,name:'Different customer name'}),{
    status:409,message:'该邮箱已由 Sherry（录入于 2026-12-04 03:20） 登记，请联系对应负责人核对。'
  });
  const contact=ask('Sherry','save',{...fields,name:'With contact',email:'contact@example.com',phone:' +65 6123 4567 ',country:' 新加坡 '});
  assert.deepEqual(ask('Sherry','list',{query:'+65 6123'}).customers[0].legacy,{phone:'+65 6123 4567',country:'新加坡'});
  assert.equal(ask('Demi','list',{query:'+65 6123'}).total,0);
  const contactFields={...fields,id:contact.id,name:'With contact',email:'contact@example.com'};
  ask('Sherry','save',{...contactFields,country:'Singapore'});
  assert.deepEqual(ask('Ella','list',{query:'contact@example.com'}).customers[0].legacy,{phone:'+65 6123 4567',country:'Singapore'});
  ask('Sherry','save',{...contactFields,phone:'',country:''});
  assert.equal(ask('Sherry','list',{query:'+65 6123'}).total,0);
  assert.deepEqual(ask('Sherry','list',{query:'contact@example.com'}).customers[0].legacy,{phone:'',country:''});
  assert.throws(()=>ask('Sherry','save',{id:pending.id,name:pending.name,source:'其他',email:''}),{status:400});
  assert.throws(()=>ask('Sherry','save',{id:pending.id,name:pending.name,source:'其他',email:'SECOND@example.com'}),{status:409});
  ask('Sherry','save',{id:pending.id,name:pending.name,source:'其他',source_detail:'展会',email:'restored@example.com'});
  assert.equal(ask('Sherry','list',{email_status:'missing'}).total,0);
  assert.equal(ask('Sherry','list',{query:'restored@example.com'}).customers[0].created_at,'2025-01-02');

  ask('boss','import',{customers:[{owner:'Ella',name:'Existing customer',created_at:'2025-02-03',emails:['second@example.com']}]});
  store.db.prepare('UPDATE customer_directory SET created_at=? WHERE name=?').run('','Existing customer');
  assert.throws(()=>ask('Sherry','save',{...contactFields,email:'second@example.com'}),{
    status:409,message:'该邮箱已由 Demi（录入于 2025-02-03）、Ella（录入日期未记录） 登记，请联系对应负责人核对。'
  });
  assert.equal(ask('Sherry','list',{query:'second@example.com'}).total,0);

  const productFields={name:'Product notes customer',email:'product@example.com',source:'AI'};
  const combined='充气滑梯\n下周跟进';
  const legacyId=ask('Sherry','save',{...productFields,product:'充气滑梯',notes:'下周跟进'}).id;
  const readProduct=()=>ask('Sherry','list',{query:'product@example.com'}).customers[0];
  ask('Sherry','save',{...productFields,id:legacyId,product_notes:combined,phone:'12345'});
  assert.equal(readProduct().product,'充气滑梯');
  assert.equal(readProduct().notes,'下周跟进');
  ask('Sherry','save',{...productFields,id:legacyId,product_notes:combined+'\n已发报价'});
  assert.equal(readProduct().product,combined+'\n已发报价');
  assert.equal(readProduct().notes,'');
  assert.equal(ask('Sherry','list',{query:'已发报价'}).total,1);
  ask('Sherry','save',{...productFields,id:legacyId,product_notes:''});
  assert.equal(readProduct().product,'');

  const sourceFields={name:'Referred customer',email:'referred@example.com',source:'其他'};
  for(const value of [undefined,'  ','其他']){
    assert.throws(()=>ask('Sherry','save',{...sourceFields,source_detail:value}),{
      status:400,message:'请填写具体的客户来源'
    });
  }
  const referredId=ask('Sherry','save',{...sourceFields,source_detail:' 老客户推荐 '}).id;
  const readReferral=()=>ask('Sherry','list',{query:'referred@example.com'}).customers[0];
  assert.equal(readReferral().legacy.sourceDetail,'老客户推荐');
  ask('Sherry','save',{...sourceFields,id:referredId,source:'AI'});
  assert.equal(readReferral().legacy.sourceDetail,undefined);
  assert.throws(()=>ask('Sherry','save',{...sourceFields,id:referredId}),{status:400});

  ask('boss','import',{customers:[{owner:'Sherry',name:'Trade show contact',created_at:'2025-02-03',emails:['show@example.com'],originalSource:'广交会'}]});
  const show=ask('Sherry','list',{query:'show@example.com'}).customers[0];
  ask('Sherry','save',{id:show.id,name:show.name,email:show.email,source:show.source});
  assert.equal(ask('Sherry','list',{query:'show@example.com'}).customers[0].legacy.sourceDetail,'广交会');

  for(const actor of ['Demi','Ella','Sherry','follower']){
    assert.throws(()=>ask(actor,'delete',{id:other.id}),{status:403});
  }
  assert.throws(()=>ask('boss','delete'),{status:400});
  assert.deepEqual(ask('boss','delete',{id:other.id}),{id:other.id,deleted:true});
  assert.throws(()=>ask('boss','delete',{id:other.id}),{status:404});
  assert.equal(ask('Demi','list',{query:'main@example.com'}).total,0);
  assert.equal(ask('boss','list',{query:'second@example.com'}).customers[0].owner,'Ella');
  assert.throws(()=>ask('Sherry','save',{...fields,email:'second@example.com'}),{status:409});
  assert.ok(ask('Sherry','save',{...fields,email:'main@example.com'}).id);
});

test('salespersons can save multiple customer emails with atomic company-wide checks', t => {
  const store=new TencentDataStore(':memory:');
  t.after(()=>store.db.close());
  const sherry=store.upsertAccount({email:'sherry@inflatable-zone.com',role:'business'}).id;
  const demi=store.upsertAccount({email:'demi@inflatable-zone.com',role:'business'}).id;
  const save=(user,fields)=>store.customerDirectory(user,{action:'save',name:'Customer',source:'询盘',...fields});
  const search=(user,query)=>store.customerDirectory(user,{action:'list',query}).customers;
  const a='one@example.com', b='two@example.com', c='three@example.com', taken='registered@example.com';
  const registered=save(demi,{email:taken});
  store.db.prepare('UPDATE customer_directory SET created_at=? WHERE id=?').run('2025-04-06',registered.id);
  assert.throws(()=>save(sherry,{emails:[a,taken]}),{
    status:409,message:'邮箱 registered@example.com 已由 Demi（录入于 2025-04-06） 登记，请联系对应负责人核对。'
  });
  assert.equal(search(sherry,a).length,0);
  assert.throws(()=>save(sherry,{emails:[]}),{status:400});
  assert.throws(()=>save(sherry,{emails:[a,'bad address']}),{status:400});
  assert.throws(()=>save(sherry,{emails:[a,' ONE@example.com ']}),{status:400});

  const {id}=save(sherry,{emails:[' ONE@example.com ',b]});
  assert.equal(search(sherry,b)[0].id,id);
  assert.deepEqual(new Set(search(sherry,a)[0].email.split('\n')),new Set([a,b]));
  assert.throws(()=>save(sherry,{id,emails:[a,c,taken]}),{status:409});
  assert.equal(search(sherry,b)[0].id,id);
  assert.equal(search(sherry,c).length,0);
  save(sherry,{id,emails:[a,c]});
  assert.equal(search(sherry,c)[0].id,id);
  assert.equal(search(sherry,b).length,0);
  assert.ok(save(demi,{emails:[b]}).id);
  assert.throws(()=>save(demi,{id,emails:[a,c]}),{status:404});
  save(sherry,{id,email:a});
  assert.equal(search(sherry,c)[0].id,id);
});
