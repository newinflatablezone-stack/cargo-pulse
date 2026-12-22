import test from 'node:test';
import assert from 'node:assert/strict';
import { TencentDataStore } from '../server/tencent-data-core.mjs';

test('active supervisors and followers manage partners, sales cannot write',t=>{
  const store=new TencentDataStore(':memory:');
  t.after(()=>store.db.close());
  const boss=store.upsertAccount({email:'505863160@qq.com',role:'business'});
  store.put('profiles',{...store.profile(boss.id),role:'business'});
  const follower=store.upsertAccount({email:'follow@example.com',role:'follower'});
  const sales=store.upsertAccount({email:'sales@example.com',role:'business'});
  const save=(user,body,id)=>store.mutate('partners',id?'PATCH':'POST',new URL('https://example.org/partners'+(id?'?id=eq.'+id:'')),body,user.id)[0];
  for(const kind of ['factory','forwarder']){
    const row=save(boss,{kind,name:'Original'});
    assert.equal(row.active,true);
    assert.equal(save(follower,{name:'Updated'},row.id).name,'Updated');
    assert.equal(save(boss,{name:'Final'},row.id).name,'Final');
    assert.throws(()=>save(sales,{name:'Blocked'},row.id),{status:403});
    assert.throws(()=>save(sales,{kind,name:'Blocked'}),{status:403});
  }
  store.setUserActive(follower.id,false);
  assert.throws(()=>save(follower,{kind:'factory',name:'Blocked'}),{status:403});
});

test('only Mark forwarders merge, repeat runs and future writes are safe',t=>{
  const store=new TencentDataStore(':memory:');
  t.after(()=>store.db.close());
  const raw=store.db.prepare('INSERT INTO records(table_name,record_id,data) VALUES(?,?,?)');
  for(const name of ['MARK','mark','Mark','Market']){
    raw.run('partners',name,JSON.stringify({id:name,kind:'forwarder',name,active:name!=='Mark'}));
  }
  store.put('partners',{id:'factory',kind:'factory',name:'MARK'});
  for(const table of ['orders','order_shipments'])raw.run(table,'1',JSON.stringify({id:'1',forwarder_name:' MARK ',notes:'mark'}));
  store.mergeMarkForwarders();
  store.mergeMarkForwarders();
  assert.deepEqual(store.all('partners').map(p=>p.name).sort(),['MARK','Mark','Market']);
  assert.equal(store.all('partners').find(p=>p.id==='Mark').active,true);
  for(const table of ['orders','order_shipments']){
    assert.deepEqual(store.all(table)[0],{id:'1',forwarder_name:'Mark',notes:'mark'});
    assert.equal(store.put(table,{id:'2',forwarder_name:'mark'}).forwarder_name,'Mark');
  }
  assert.throws(()=>store.savePartner({id:'dup',kind:'forwarder',name:'mArk'}),{status:409});
});
