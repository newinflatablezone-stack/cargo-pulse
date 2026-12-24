/* Rebuild with node scripts/build-remote-postcodes.mjs DHL.xlsx UPS.xlsx
   DHL Remote Area Locations, effective 2026-08-09 (XLSX served at PDF URL):
   https://www.dhl.de/dam/jcr%3A7fb06870-9483-42a2-8532-1c30f7ac0f37/dhl-express-remote-area-list-2026.pdf
   UPS destination Remote Area Surcharge only (exclude ordinary delivery surcharges):
   https://assets.ups.com/adobe/assets/urn:aaid:aem:b38785e4-bf16-448d-ac8c-49e0f7d414d6/original/as/ea-surcharge-en-GLOBAL.xlsx */
import {createRequire} from 'node:module';
import fs from 'node:fs';
const x=createRequire(import.meta.url)('@e965/xlsx');
const scope=new Set('US CA AU NZ AL AD AT BY BE BA BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LT LI LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH UA GB KV FO GG GL IC PR XK TR GE KZ'.split(' '));
const result={};
function read(file,sheet){
 const book=x.readFile(file,{dense:true});
 if(!book.Sheets[sheet])throw Error('Missing '+sheet);
 return x.utils.sheet_to_json(book.Sheets[sheet],{header:1,blankrows:false,raw:false}).slice(2);
}
function add(code,type,start,end){
 if(!scope.has(code)||!start)return;
 const c=code==='IC'?'ES':code;
 const data=result[c]??={};
 const clean=v=>v.replace(/[ -]/g,'').toUpperCase();
 const width=c==='GB'?0:(data.width??=clean(start).length);
 const lo=clean(start).padStart(width,'0'),hi=clean(end||start).padStart(width,'0');
 if(c!=='GB'&&(lo.length!==hi.length||lo>hi||!/^([A-Z0-9]+)$/.test(lo+hi)))throw Error([c,lo,hi].join(' '));
 (data[type]??=[]).push(lo===hi?lo:lo+':'+hi);
}
for(const [,c,city,lo,hi] of read(process.argv[2],'Remote Area Locations')){
 if(city&&scope.has(c)&&!lo)((result[c]??={}).towns??=[]).push(city);
 add(c,'dhl',lo,hi);
}
for(const [,c,lo,hi,,,fee] of read(process.argv[3],'EAS Definitions')){
 if(/remote area surcharge/i.test(fee))add(c,c==='GB'&&lo.includes(' ')?'sector':'ups',lo,hi);
}
for(const entry of Object.values(result)){
 for(const carrier of ['dhl','ups','sector'])if(entry[carrier])entry[carrier]=[...new Set(entry[carrier])].sort().join(',');
}
if(!result.US?.ups||!result.CA?.dhl||!result.NZ?.dhl)throw Error('Missing postcode data');
fs.writeFileSync('remote-postcodes.json',JSON.stringify(result,null,1)+'\n');
