import test from 'node:test';
import assert from 'node:assert/strict';
import {addressRisk,bindAddressRisk} from '../remote-address.mjs';

test('离岛和双渠道偏远邮编触发红色核价及派送提醒',()=>{
 for(const [country,address] of [
  ['美国','A Smith\nHonolulu HI 96815-1234\nuser@example.com\n+1 555 123 4567'],
  ['','Juneau AK 99801 USA'],['Canada','Iqaluit, NU X0A 0H0'],['澳大利亚','NT 0822'],
  ['NZ','Waitangi, Chatham Islands 8942'],['英国','Lerwick ZE1 0AA'],['FR','20000 Ajaccio'],
  ['España','35001 Las Palmas'],['葡萄牙','9000-001 Funchal'],['挪威','9170 Longyearbyen']
 ]){
  const result=addressRisk(country,address);
  assert.equal(result?.level,'red',address);
  assert.match(result.message,/确认运费及海运能否派送/);
 }
});
test('单渠道偏远邮编与城镇触发黄色提醒',()=>{
 for(const [country,address] of [['US','Barre MA 01005'],['NZ','RD1 0170'],['荷兰','1791 AB Den Burg'],['爱尔兰','Ventry, Kerry']]){
  assert.equal(addressRisk(country,address)?.level,'yellow',address);
 }
});
test('正常城市、门牌号、邮箱和电话不误报',()=>{
 for(const [country,address] of [
  ['美国','96815 Hawaii Ave, San Diego CA 92101'],['美国','100 Main Street, New York NY 10001\n96815@example.org\n+1 968 150 1234'],
  ['英国','London SW1A 1AA'],['加拿大','Toronto ON M5V 3A8'],['澳洲','Sydney NSW 2000'],
  ['新西兰','Auckland 1010'],['法国','75001 Paris'],['德国','10115 Berlin'],['西班牙','28001 Madrid'],
  ['美国',''],['',''],['德国','Honolulu HI 96815']
 ])assert.equal(addressRisk(country,address),null,address);
});
test('跟单预填、修改地址及切换国家时在地址后更新唯一提示',t=>{
 const note={dataset:{},setAttribute(){}};
 const original=globalThis.document;
 globalThis.document={createElement:()=>note};
 t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document});
 const address=new EventTarget(),country=new EventTarget();
 address.value='Honolulu, HI 96815';country.value='美国';
 let shown;
 address.after=n=>{shown=n};
 const form={elements:{customer_info:address,destination_country:country},querySelector:()=>shown};
 bindAddressRisk(form);
 assert.equal(shown.dataset.addressRisk,'red');
 address.value='Boston MA 02108';address.dispatchEvent(new Event('input'));
 assert.equal(note.hidden,true);
 address.value='0170';country.value='新西兰';country.dispatchEvent(new Event('change'));
 assert.equal(note.dataset.addressRisk,'yellow');
 assert.equal(note.hidden,false);
});
