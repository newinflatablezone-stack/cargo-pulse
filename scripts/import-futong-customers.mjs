import {readFile} from 'node:fs/promises';
import xlsx from '@e965/xlsx';

const headers=['客户代码','客户简称','客户名称','电话','国家/地区','所属地区','客户来源','主营产品','客户种类','客户类型','创建日期','业务员'];
const owners=new Set(['Ella','Sherry','Demi','Rayna']);
const emailPattern=/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g;
const [file,option]=process.argv.slice(2);
const token=process.env.KIS_CUSTOMER_IMPORT_TOKEN;
if(!file || (option && option!=='--check') || (option!=='--check' && !token)){
  console.error('用法：node scripts/import-futong-customers.mjs <富通文件> [--check]。正式导入需要主管的 KIS_CUSTOMER_IMPORT_TOKEN。');
  process.exit(1);
}

try{
  const workbook=xlsx.read(await readFile(file),{cellDates:false});
  const sheet=workbook.SheetNames.map(name=>workbook.Sheets[name]).find(item=>{
    const header=xlsx.utils.sheet_to_json(item,{header:1,range:'A1:L1',defval:''})[0];
    return headers.every((value,i)=>String(header?.[i]??'').trim()===value);
  });
  if(!sheet)throw Error('未找到富通客户汇总的标准表头。');
  const rows=xlsx.utils.sheet_to_json(sheet,{header:1,range:1,defval:'',blankrows:false});
  const customers=rows.map((row,index)=>{
    const [code,alias,name,phone,country,region,originalSource,product,category,type,date,owner]=row.map(value=>String(value??'').trim());
    const day=xlsx.SSF.parse_date_code(Number(date),{date1904:Boolean(workbook.Workbook?.WBProps?.date1904)});
    if(!day||!owners.has(owner)||!(name||alias||code))throw Error('第 '+(index+2)+' 行的名称、创建日期或负责人无效。');
    const created_at=[day.y,String(day.m).padStart(2,'0'),String(day.d).padStart(2,'0')].join('-');
    const emails=[...new Set([code,alias,name].flatMap(value=>value.toLowerCase().match(emailPattern)||[]))];
    return {code,alias,name:name||alias||code,phone,country,region,originalSource,product,category,type,owner,created_at,emails};
  });
  if(option==='--check'){
    console.log(JSON.stringify({rows:customers.length,withoutEmail:customers.filter(row=>!row.emails.length).length}));
  }else{
    const request=async body=>{
      const response=await fetch('https://kis.net/rest/v1/rpc/customer_directory',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(90_000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)
      });
      const data=await response.json().catch(()=>null);
      if(!response.ok)throw Error(data?.message||'Kis.net 请求失败（HTTP '+response.status+'）');
      return data;
    };
    if(!(await request({action:'list'}))?.canImport)throw Error('导入需要主管权限。');
    const result=await request({action:'import',customers});
    const [{total:withEmail},{total:missingEmail}]=await Promise.all([
      request({action:'list'}),request({action:'list',email_status:'missing'})
    ]);
    console.log(JSON.stringify({...result,total:withEmail+missingEmail,withEmail,missingEmail}));
  }
}catch(error){
  console.error(error.message);
  process.exitCode=1;
}
