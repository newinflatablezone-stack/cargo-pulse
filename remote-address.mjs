import freight from './remote-freight.json' with {type:'json'};
import postcodes from './remote-postcodes.json' with {type:'json'};
import {classifyDestination} from './server/destination-risk.mjs';

const aliases={
 US:'美国|美國|USA|United States|United States of America',CA:'加拿大|Canada',AU:'澳大利亚|澳洲|Australia',NZ:'新西兰|New Zealand',
 GB:'英国|UK|United Kingdom|Scotland|England|Wales|Northern Ireland',IE:'爱尔兰|Ireland',ES:'西班牙|Spain|España',PT:'葡萄牙|Portugal',
 DE:'德国|Germany|Deutschland',FR:'法国|France',IT:'意大利|Italy|Italia',NL:'荷兰|Netherlands|Nederland',BE:'比利时|Belgium',LU:'卢森堡|Luxembourg',
 AT:'奥地利|Austria|Österreich',CH:'瑞士|Switzerland|Schweiz',DK:'丹麦|Denmark|Danmark',NO:'挪威|Norway|Norge',FI:'芬兰|Finland|Suomi',
 SE:'瑞典|Sweden|Sverige',IS:'冰岛|Iceland',AL:'阿尔巴尼亚|Albania',AD:'安道尔|Andorra',BY:'白俄罗斯|Belarus',BA:'波黑|Bosnia and Herzegovina',
 BG:'保加利亚|Bulgaria',HR:'克罗地亚|Croatia|Hrvatska',CY:'塞浦路斯|Cyprus',CZ:'捷克|Czechia|Czech Republic',EE:'爱沙尼亚|Estonia',
 GR:'希腊|Greece|Hellas',HU:'匈牙利|Hungary',LV:'拉脱维亚|Latvia',LT:'立陶宛|Lithuania',LI:'列支敦士登|Liechtenstein',MT:'马耳他|Malta',
 MD:'摩尔多瓦|Moldova',MC:'摩纳哥|Monaco',ME:'黑山|Montenegro',MK:'北马其顿|North Macedonia',PL:'波兰|Poland|Polska',RO:'罗马尼亚|Romania',
 RU:'俄罗斯|Russia|Russian Federation',SM:'圣马力诺|San Marino',RS:'塞尔维亚|Serbia',SK:'斯洛伐克|Slovakia',SI:'斯洛文尼亚|Slovenia',UA:'乌克兰|Ukraine',
 KV:'科索沃|Kosovo|XK',TR:'土耳其|Turkey|Türkiye',GE:'格鲁吉亚|Georgia',KZ:'哈萨克斯坦|Kazakhstan',VA:'梵蒂冈|Vatican City',
 FO:'法罗群岛|Faroe Islands',GL:'格陵兰|Greenland',GG:'根西岛|Guernsey',JE:'泽西岛|Jersey',IM:'马恩岛|Isle of Man',PR:'波多黎各|Puerto Rico',
 AX:'奥兰群岛|Åland Islands',SJ:'斯瓦尔巴|Svalbard',AM:'亚美尼亚|Armenia',AZ:'阿塞拜疆|Azerbaijan',GI:'直布罗陀|Gibraltar'
};
const clean=s=>String(s??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim();
const countries=new Map();
for(const [code,names] of Object.entries(aliases))for(const name of [code,...names.split('|')])countries.set(clean(name),code);

function destination(input,text){
 const name=classifyDestination(input).canonical||input;
 const explicit=countries.get(clean(name));
 if(explicit)return explicit;
 const lines=text.replace(/\bU\.S\.A?\.?/g,'USA').split(/[\n,;，]/).map(s=>s.trim()).filter(Boolean);
 for(const line of lines.reverse()){
  if(countries.has(line)&&(line.length>2||/^(US|UK|GB|AU|NZ)$/.test(line))&&line!=='GEORGIA'&&line!=='JERSEY')return countries.get(line);
  for(const [key,c] of countries){
   if(key.length>2&&key!=='GEORGIA'&&key!=='JERSEY'&&line.endsWith(' '+key))return c;
  }
 }
 if(clean(input))return null;
 if(/\b[A-Z]\d[A-Z] ?\d[A-Z]\d\b/.test(text))return 'CA';
 if(/\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/.test(text))return 'GB';
 if(/\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|PR|GU|VI|AS|MP),?\s+\d{5}\b/.test(text))return 'US';
 if(/\b(?:NSW|ACT|VIC|QLD|SA|WA|TAS|NT),?\s+\d{4}\b/.test(text))return 'AU';
 for(const line of lines){
  const suffix=line.match(/\d\s+([A-Z]{2})$/)?.[1];
  if(suffix&&countries.has(suffix))return countries.get(suffix);
  const prefix=line.match(/^[\u3400-\u9fff]+/)?.[0];
  if(prefix)for(const [name,c] of countries)if(prefix.startsWith(name))return c;
 }
 return null;
}
function postalCode(c,text){
 if(c==='CA')return text.match(/\b[ABCEGHJ-NPRSTVXY]\d[A-Z][ -]?\d[A-Z]\d\b/)?.[0].replace(/[ -]/g,'');
 if(c==='GB')return text.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/)?.[0].replace(/\s/g,'');
 if(c==='AD')return text.match(/\bAD\d{3}\b/)?.[0];
 const width=postcodes[c]?.width;
 if(!width)return;
 const pattern=({US:'\\d{5}(?:-\\d{4})?',PT:'\\d{4}[- ]?\\d{3}',PL:'\\d{2}[- ]?\\d{3}',NL:'\\d{4}(?: *[A-Z]{2})?',CZ:'\\d{3} ?\\d{2}',SK:'\\d{3} ?\\d{2}',SE:'\\d{3} ?\\d{2}',GR:'\\d{3} ?\\d{2}'})[c]||'\\d{'+width+'}';
 const re=new RegExp('\\b'+pattern+'\\b','g');
 let best,score=0;
 for(const line of text.split('\n')){
  for(const m of line.matchAll(re)){
   const before=line.slice(0,m.index).trim(),after=line.slice(m.index+m[0].length).trim();
   if(/(?:APT|UNIT|SUITE|BOX|ROOM|TEL|PHONE|FLAT|#)\s*$/.test(before))continue;
   if(/^(?:[A-Z0-9.'-]+ +){0,4}(?:STREET|ST|ROAD|RD|AVE|AVENUE|DRIVE|DR|LN|LANE|BLVD|WAY|HWY)\b/.test(after))continue;
   const rank=/(?:ZIP|POSTCODE|POSTAL CODE|邮编)[:： ]*$/.test(before)?5:
    !after||/^[,;，]/.test(after)?4:/^(?:US|CA|AU|NZ)$/.test(c)&&!before?0:2;
   if(rank&&rank>=score){best=m[0].slice(0,c==='US'?5:undefined).replace(/\D/g,'');score=rank}
  }
 }
 return best;
}

const cache=new Map();
function matches(c,source,value){
 const ranges=postcodes[c]?.[source];
 if(!ranges||!value)return false;
 const key=c+source;
 if(!cache.has(key))cache.set(key,ranges.split(',').map(pair=>pair.split(':')));
 return cache.get(key).some(([lo,hi])=>hi?lo.length===value.length&&lo<=value&&value<=hi:lo===value);
}
function carrierMatch(c,zip){
 if(c==='GB'&&zip){
  const district=zip.slice(0,-3),sector=zip.slice(0,-2);
  const ups=matches(c,'sector',sector)||postcodes.GB.ups.split(',').some(pair=>{
   const [lo,hi=lo]=pair.split(':'),area=lo.match(/^[A-Z]+/)[0];
   const n=Number(district.slice(area.length));
   return district.match(/^[A-Z]+/)[0]===area&&(lo===area||n>=Number(lo.slice(area.length))&&n<=Number(hi.slice(area.length)));
  });
  return [matches(c,'dhl',sector),ups];
 }
 return [matches(c,'dhl',zip),matches(c,'ups',zip)];
}

// Geographic flags prompt a freight quote. A parcel surcharge is not a sea-service ban.
const islandCodes={
 US:/^(?:967|968|969|99[5-9]|00[679])/,CA:/^[XY]/,AU:/^(?:2898|2899|6798|6799)$/,NZ:/^8942$/,
 GB:/^(?:HS|ZE|IM|GY|JE|KW1[5-7]|PA[6-7]\d|TR2[1-5])/,ES:/^(?:35|38|07|51|52)/,PT:/^9/,
 FR:/^(?:20|97|98[67-8])/,NO:/^917/,FI:/^22/,IT:/^(?:090|091|07[0-9]|08[0-9]|92031|91017)/
};
const regionNames={
 US:/\b(?:HAWAII|ALASKA|GUAM|PUERTO RICO|US VIRGIN ISLANDS|AMERICAN SAMOA)\b|夏威夷|阿拉斯加|关岛|波多黎各/,
 CA:/\b(?:NUNAVUT|YUKON|NORTHWEST TERRITORIES)\b|努纳武特|育空/,
 AU:/\b(?:NORFOLK ISLAND|CHRISTMAS ISLAND|COCOS ISLANDS|LORD HOWE ISLAND)\b/,
 NZ:/\b(?:CHATHAM ISLANDS?|STEWART ISLAND|GREAT BARRIER ISLAND)\b/,
 GB:/\b(?:SHETLAND|ORKNEY|OUTER HEBRIDES|ISLE OF MAN|ISLES OF SCILLY)\b/,
 ES:/\b(?:CANARY ISLANDS|ISLAS CANARIAS|TENERIFE|GRAN CANARIA|IBIZA|MALLORCA)\b/,
 PT:/\b(?:AZORES|ACORES|MADEIRA)\b/,FR:/\b(?:CORSE|CORSICA|REUNION|GUADELOUPE|MARTINIQUE)\b/,
 GR:/\b(?:SANTORINI|MYKONOS|RHODES|CRETE)\b/,IT:/\b(?:SARDEGNA|SARDINIA|LAMPEDUSA)\b/,
 DK:/\b(?:GREENLAND|FAROE ISLANDS)\b/,NO:/\bSVALBARD\b/
};
// ArcBest ARC 111-J item 756: US ZIPs and Canadian forward sortation areas.
// These are last-mile quote prompts, not ocean freight tariffs.
const usTruck=new Set(freight.US.split(','));
const caTruck=new Set(freight.CA.split(','));
function truckRisk(c,zip,places){
 if(c==='US' && (usTruck.has(zip)||/^58[678]/.test(zip)))return '美国偏远卡派区域';
 if(c==='CA' && caTruck.has(zip?.slice(0,3)))return '加拿大偏远卡派区域';
 if(c==='NZ' && /\b(?:RD\s*\d+|RURAL DELIVERY)\b/.test(places))return '新西兰乡村派送';
 if(c==='AU' && /\b(?:TASMANIA|TAS|ALICE SPRINGS|COOBER PEDY|BROOME|MOUNT ISA)\b/.test(places))return '跨海或内陆长途派送';
 if(c==='GB' && /^(?:IV|KW|PH(?:3[0-9]|4[0-4]))/.test(zip))return '苏格兰高地及北部派送';
 if(c==='IT' && /^(?:90|91|92|93|94|95|96|97|98)\d{3}$/.test(zip))return '西西里岛派送';
 if(c==='NO' && /^9\d{3}$/.test(zip))return '挪威北部长途派送';
 if(c==='FI' && /^9[6-9]\d{3}$/.test(zip))return '芬兰北部长途派送';
 return '';
}

export function addressRisks(country,address,mode='',method=''){
 const text=clean(address).replace(/\S+@\S+/g,' ').replace(/(?:\+?\d[ ().-]*){9,}\d/g,' ');
 if(!text.trim())return [];
 const c=destination(country,text);
 if(!c)return [];
 const zip=postalCode(c,text);
 const places=text.split(/[\n,;，]/).filter(part=>!/\b(?:STREET|ROAD|DRIVE|AVENUE|BLVD|ST|RD|DR|AVE|LN|WAY)\b/.test(part)).join(', ');
 const region=['FO','GL','GG','JE','IM','PR','AX','SJ'].includes(c)||islandCodes[c]?.test(zip||'')||regionNames[c]?.test(places);
 const risks=[];
 const warehouse=mode==='overseas_warehouse';
 const selected=warehouse?method:mode;
 const both=!selected||selected==='other';
 const port=mode==='domestic_sea_port';
 const truck=warehouse&&method==='truck';
 const air=mode==='air_freight';
 if(both||port||truck||air||mode==='domestic_sea'){
  const reason=region?'离岛或特殊派送区域':!port&&truckRisk(c,zip,places);
  if(reason){
   const label=port?'海运到港':air?'空运':truck||warehouse?'海外仓卡派':'海运到门';
   const action=port?'请先核实目的港能否接货及中转费用。':region?
    '常规线路可能无法送到门，请先确认派送范围和运费。':'末端派送可能加收费用，请先向货代核价。';
   risks.push({channel:'freight',level:region?'red':'yellow',message:label+' · '+[aliases[c].split('|')[0],zip].filter(Boolean).join(' ')+'（'+reason+'）。'+action});
  }
 }
 if(both||mode==='domestic_express'||(warehouse&&method==='express')){
  const [dhlZip,ups]=carrierMatch(c,zip);
  const town=postcodes[c]?.towns?.find(t=>places.split(',').some(v=>v.trim()===clean(t)));
  const dhl=dhlZip||Boolean(town);
  if(dhl||ups){
   const carriers=dhl&&ups?'DHL、UPS 均列为偏远地区':(dhl?'DHL':'UPS')+' 偏远派送区';
   const target=[aliases[c].split('|')[0],zip||town].filter(Boolean).join(' ');
   risks.push({channel:'express',level:dhl&&ups?'red':'yellow',message:'快递 · '+target+'（'+carriers+'）。可能加收偏远费，请先核实快递报价。'});
  }
 }
 return risks;
}

export function bindAddressRisk(form){
 const {customer_info:address,destination_country:country,shipping_mode:mode,overseas_method:method}=form.elements;
 if(!address||form.querySelector('[data-address-risk]'))return;
 const notes=['freight','express'].map(channel=>{
  const note=document.createElement('span');
  note.hidden=true;
  note.setAttribute('role','status');
  note.dataset.addressRisk='';
  note.dataset.channel=channel;
  return note;
 });
 address.after(...notes);
 function update(){
  const risks=addressRisks(country?.value||'',address.value,mode?.value,method?.value);
  for(const note of notes){
   const risk=risks.find(item=>item.channel===note.dataset.channel);
   note.textContent=risk?.message||'';
   note.dataset.addressRisk=risk?.level||'';
   note.hidden=!risk;
  }
 }
 for(const field of [address,country,mode,method].filter(Boolean)){
  field.addEventListener('input',update);
  field.addEventListener('change',update);
 }
 update();
}
