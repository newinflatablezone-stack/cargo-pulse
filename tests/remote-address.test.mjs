import test from 'node:test';
import assert from 'node:assert/strict';
import {addressRisks,bindAddressRisk} from '../remote-address.mjs';

test('模拟已确认停送，仅命中指定线路和邮编，其他线路仍按偏远程度判断',()=>{
 const exclusions=new Set(['domestic_sea:GB:IV519AB']);
 const risks=addressRisks('GB','Portree IV51 9AB','','',exclusions);
 assert.deepEqual(risks.map(r=>r.level),['red','yellow']);
 assert.match(risks[0].message,/已确认无法送达/);
 assert.deepEqual(addressRisks('GB','London SW1A 1AA','domestic_sea','',exclusions),[]);
 assert.equal(addressRisks('GB','Portree IV51 9AB','overseas_warehouse','truck',exclusions)[0].level,'yellow');
});

test('一般离岛海运提示核价，不直接判定为极偏远',()=>{
 for(const [country,address] of [
  ['美国','A Smith\nHonolulu HI 96815-1234\nuser@example.com\n+1 555 123 4567'],
  ['','Juneau AK 99801 USA'],
  ['英国','Lerwick ZE1 0AA'],['FR','20000 Ajaccio'],
  ['España','35001 Las Palmas'],['葡萄牙','9000-001 Funchal']
 ]){
  const [result]=addressRisks(country,address,'domestic_sea');
  assert.equal(result?.level,'yellow',address);
  assert.match(result.message,/海运到门.*一般偏远/);
 }
});
test('单渠道偏远邮编与城镇触发黄色提醒',()=>{
 for(const [country,address] of [['US','Barre MA 01005'],['NZ','RD1 0170'],['荷兰','1791 AB Den Burg'],['爱尔兰','Ventry, Kerry']]){
  assert.equal(addressRisks(country,address,'domestic_express')[0]?.level,'yellow',address);
 }
});
test('正常城市、门牌号、邮箱和电话不误报',()=>{
 for(const [country,address] of [
  ['美国','96815 Hawaii Ave, San Diego CA 92101'],['美国','100 Main Street, New York NY 10001\n96815@example.org\n+1 968 150 1234'],
  ['英国','London SW1A 1AA'],['加拿大','Toronto ON M5V 3A8'],['澳洲','Sydney NSW 2000'],
  ['新西兰','Auckland 1010'],['法国','75001 Paris'],['德国','10115 Berlin'],['西班牙','28001 Madrid'],
  ['美国',''],['',''],['德国','Honolulu HI 96815']
 ])assert.deepEqual(addressRisks(country,address),[],address);
});
test('快递名单不作为海运依据，海运地理提示不作为快递承运商依据',()=>{
 assert.deepEqual(addressRisks('AU','NT 0822','domestic_sea'),[]);
 assert.equal(addressRisks('AU','NT 0822','domestic_express')[0].level,'yellow');
 assert.deepEqual(addressRisks('US','Honolulu HI 96815','domestic_express'),[]);
 const [port]=addressRisks('US','Honolulu HI 96815','domestic_sea_port');
 assert.match(port.message,/海运到港.*目的港/);
 assert.doesNotMatch(port.message,/到门|快递/);
 assert.deepEqual(addressRisks('US','WY 82190','domestic_sea_port'),[]);
 assert.equal(addressRisks('US','WY 82190','domestic_sea')[0].level,'yellow');
 assert.equal(addressRisks('CA','V0A 1H0','domestic_sea')[0].level,'yellow');
});
test('稍后选择时分别显示，海外仓按末端方式切换',()=>{
 const check=(mode,method)=>addressRisks('英国','Portree IV51 9AB',mode,method).map(x=>[x.channel,x.level]);
 assert.deepEqual(check(),[['freight','yellow'],['express','yellow']]);
 assert.deepEqual(check('overseas_warehouse','express'),[['express','yellow']]);
 assert.deepEqual(check('overseas_warehouse','truck'),[['freight','yellow']]);
 assert.deepEqual(check('domestic_sea','express'),[['freight','yellow']]);
});
test('跟单预填、修改地址、国家和运输方式时更新提示，无重复或残留',t=>{
 const original=globalThis.document;
 globalThis.document={createElement:()=>({dataset:{},setAttribute(){}})};
 t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document});
 const address=new EventTarget(),country=new EventTarget(),mode=new EventTarget(),method=new EventTarget();
 address.value='Portree IV51 9AB';country.value='英国';
 let notes;
 address.after=(...items)=>{notes=items};
 const form={elements:{customer_info:address,destination_country:country,shipping_mode:mode,overseas_method:method},querySelector:()=>notes?.[0]};
 bindAddressRisk(form);
 bindAddressRisk(form);
 const levels=()=>notes.map(n=>n.hidden?'':n.dataset.addressRisk);
 assert.deepEqual(levels(),['yellow','yellow']);
 mode.value='domestic_express';mode.dispatchEvent(new Event('change'));
 assert.deepEqual(levels(),['','yellow']);
 mode.value='domestic_sea';mode.dispatchEvent(new Event('change'));
 assert.deepEqual(levels(),['yellow','']);
 address.value='London SW1A 1AA';address.dispatchEvent(new Event('input'));
 assert.deepEqual(levels(),['','']);
 address.value='Honolulu HI 96815';country.value='美国';country.dispatchEvent(new Event('change'));
 assert.deepEqual(levels(),['yellow','']);
});

test('极偏远不依赖承运商名单，两种运输方式均标红但不声称停运',()=>{
 for(const [country,address] of [['Canada','Iqaluit, NU X0A 0H0'],['NZ','Waitangi, Chatham Islands 8942'],['挪威','9170 Longyearbyen'],['US','Nome AK 99762'],['AU','Christmas Island 6798'],['GL','3900 Nuuk']]){
  for(const mode of ['domestic_sea','domestic_express']){
   const [risk]=addressRisks(country,address,mode);
   assert.equal(risk?.level,'red',address);
   assert.match(risk.message,/极偏远/);
   assert.doesNotMatch(risk.message,/无法送达/);
  }
 }
});
