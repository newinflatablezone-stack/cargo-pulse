import test from 'node:test';
import assert from 'node:assert/strict';
import {addressRisks,bindAddressRisk} from '../remote-address.mjs';

test('业务员地址没有独立国家字段时按国家、州及邮编识别，不能单凭数字猜国家',()=>{
 for(const [address,mode,level] of [
  ['Alex\nHonolulu, HI, 96815, United States\nuser@example.com\n+1 808 555 0146','domestic_sea','red'],
  ['Portree, IV51 9AB, UK','domestic_express','red'],
  ['Barre MA 01005','domestic_express','yellow'],
  ['Darwin, NT 0822','domestic_express','red'],
  ['RD1 0170, New Zealand','domestic_express','yellow'],
  ['Iqaluit, NU X0A 0H0','domestic_sea','red'],
  ['美国夏威夷 Honolulu HI 96815','domestic_sea','red']
 ])assert.equal(addressRisks('',address,mode)[0]?.level,level,address);
 assert.deepEqual(addressRisks('','John\n0170\nexample@example.org'),[]);
});

test('认领预填地址直接预警，新建时输入和切换方式不依赖国家控件',t=>{
 const original=globalThis.document;
 globalThis.document={createElement:()=>({dataset:{},setAttribute(){}})};
 t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document});
 const address=new EventTarget(),mode=new EventTarget();
 address.value='Portree IV51 9AB, United Kingdom';mode.value='domestic_sea';
 let notes;
 address.after=(...items)=>{notes=items};
 bindAddressRisk({elements:{customer_info:address,shipping_mode:mode},querySelector:()=>null});
 const visible=()=>notes.filter(n=>!n.hidden).map(n=>n.dataset.addressRisk);
 assert.deepEqual(visible(),['yellow']);
 mode.value='domestic_express';mode.dispatchEvent(new Event('change'));
 assert.deepEqual(visible(),['red']);
 address.value='London SW1A 1AA, UK';address.dispatchEvent(new Event('input'));
 assert.deepEqual(visible(),[]);
});

test('海运离岛和特殊区域触发红色核价及派送提醒',()=>{
 for(const [country,address] of [
  ['美国','A Smith\nHonolulu HI 96815-1234\nuser@example.com\n+1 555 123 4567'],
  ['','Juneau AK 99801 USA'],['Canada','Iqaluit, NU X0A 0H0'],
  ['NZ','Waitangi, Chatham Islands 8942'],['英国','Lerwick ZE1 0AA'],['FR','20000 Ajaccio'],
  ['España','35001 Las Palmas'],['葡萄牙','9000-001 Funchal'],['挪威','9170 Longyearbyen']
 ]){
  const [result]=addressRisks(country,address,'domestic_sea');
  assert.equal(result?.level,'red',address);
  assert.match(result.message,/海运到门.*确认派送范围/);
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
 assert.equal(addressRisks('AU','NT 0822','domestic_express')[0].level,'red');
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
 assert.deepEqual(check(),[['freight','yellow'],['express','red']]);
 assert.deepEqual(check('overseas_warehouse','express'),[['express','red']]);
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
 assert.deepEqual(levels(),['yellow','red']);
 mode.value='domestic_express';mode.dispatchEvent(new Event('change'));
 assert.deepEqual(levels(),['','red']);
 mode.value='domestic_sea';mode.dispatchEvent(new Event('change'));
 assert.deepEqual(levels(),['yellow','']);
 address.value='London SW1A 1AA';address.dispatchEvent(new Event('input'));
 assert.deepEqual(levels(),['','']);
 address.value='Honolulu HI 96815';country.value='美国';country.dispatchEvent(new Event('change'));
 assert.deepEqual(levels(),['red','']);
});
