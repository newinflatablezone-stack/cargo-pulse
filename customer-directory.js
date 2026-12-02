import './customer-directory.css';

const sources=['询盘','下单未付','电话','AI','其他'];
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const workbookHeaders=['客户代码','客户简称','客户名称','电话','国家/地区','所属地区','客户来源','主营产品','客户种类','客户类型','创建日期','业务员'];
const calendarDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit'});
const customerDate=value=>value.includes('T')?calendarDate.format(new Date(value)):value;

export function legacyCustomerRows(xlsx, workbook) {
  const sheet=workbook.SheetNames.map(name=>workbook.Sheets[name]).find(sheet=>{
    const header=xlsx.utils.sheet_to_json(sheet,{header:1,range:'A1:L1',defval:''})[0];
    return workbookHeaders.every((value,i)=>header?.[i]?.trim()===value);
  });
  if(!sheet)throw Error('未找到富通客户汇总的标准表头。');
  const rows=xlsx.utils.sheet_to_json(sheet,{header:1,range:1,defval:'',blankrows:false});
  return rows.map((row,index)=>{
    const [code,alias,name,phone,country,region,originalSource,product,category,type,date,owner]=row.map(value=>String(value??'').trim());
    const day=xlsx.SSF.parse_date_code(Number(date),{date1904:Boolean(workbook.Workbook?.WBProps?.date1904)});
    if(!day||!['Ella','Sherry','Demi','Rayna'].includes(owner))throw Error('第 '+(index+2)+' 行的创建日期或负责人无效。');
    const created_at=[day.y,String(day.m).padStart(2,'0'),String(day.d).padStart(2,'0')].join('-');
    const emails=[...new Set([code,alias,name].flatMap(value=>value.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)||[]))];
    return {code,alias,name:name||alias||code,phone,country,region,originalSource,product,category,type,owner,created_at,emails};
  });
}

export async function mountCustomerDirectory(page,{api,onClose}) {
  page.innerHTML='<section class="customer-directory"><div class="customer-heading"><div><button type="button" class="customer-back">← 订单中心</button><h1>客户管理</h1></div><div class="customer-actions"><button type="button" class="customer-import" hidden>导入富通表格</button><button type="button" class="primary customer-add" disabled>新增客户</button></div></div><form class="customer-search"><input name="query" aria-label="搜索客户" placeholder="搜索名称、邮箱、电话或产品" maxlength="200"><select name="owner" aria-label="负责人" hidden></select><button type="submit">搜索</button></form><p class="customer-message" role="status"></p><div class="customer-results"></div><div class="customer-pagination"></div><input type="file" accept=".xls,.xlsx" class="customer-file" hidden><dialog class="customer-dialog"></dialog></section>';
  const find=selector=>page.querySelector(selector), search=find('.customer-search'), msg=find('.customer-message');
  const dialog=find('.customer-dialog'), file=find('.customer-file'), importButton=find('.customer-import');
  const request=(action,data={})=>api('/rest/v1/rpc/customer_directory',{method:'POST',body:JSON.stringify({action,...data})});
  let result, query='', owner='', revision=0;
  find('.customer-back').onclick=onClose;
  find('.customer-add').onclick=()=>openCustomer();
  search.onsubmit=event=>{event.preventDefault();query=search.elements.query.value.trim();owner=search.elements.owner.value;void load(1)};
  search.elements.owner.onchange=()=>{owner=search.elements.owner.value;void load(1)};
  importButton.onclick=()=>file.click();
  file.onchange=async()=>{
    const selected=file.files[0];
    if(!selected)return;
    file.value='';
    importButton.disabled=true;
    msg.textContent='正在读取富通表格…';
    try{
      const xlsx=await import('@e965/xlsx');
      const customers=legacyCustomerRows(xlsx,xlsx.read(await selected.arrayBuffer(),{cellDates:false}));
      msg.textContent='正在导入 '+customers.length+' 条客户记录…';
      const report=await request('import',{customers});
      await load(1);
      msg.textContent='导入 '+report.inserted+' 条，已存在 '+report.existing+' 条。其中本次导入 '+report.withoutEmail+' 条历史客户缺少邮箱。';
    }catch(error){msg.textContent=error.message||'导入失败。'}
    finally{importButton.disabled=false}
  };

  async function load(pageNumber) {
    const current=++revision;
    msg.textContent='正在读取客户…';
    try{
      const data=await request('list',{page:pageNumber,query,owner});
      if(current!==revision||!page.isConnected)return;
      result=data;
      msg.textContent='共 '+data.total+' 位客户';
      importButton.hidden=!data.canImport;
      find('.customer-add').disabled=false;
      search.elements.owner.hidden=!data.canViewAll;
      search.elements.owner.innerHTML='<option value="">全部负责人</option>'+data.owners.map(name=>'<option>'+escape(name)+'</option>').join('');
      search.elements.owner.value=owner;
      find('.customer-results').innerHTML=data.customers.length
        ? '<table><thead><tr><th>客户名称</th><th>邮箱</th><th>来源</th><th>负责人</th><th>录入日期</th><th>意向产品</th></tr></thead><tbody>'+data.customers.map((row,index)=>
          '<tr><td><button type="button" data-customer="'+index+'">'+escape(row.name)+'</button></td><td>'+escape(row.email||'—')+'</td><td>'+escape(row.legacy.originalSource||row.source)+'</td><td>'+escape(row.owner)+'</td><td>'+escape(customerDate(row.created_at))+'</td><td>'+escape(row.product||'—')+'</td></tr>').join('')+'</tbody></table>'
        : '<p class="customer-empty">没有符合条件的客户。</p>';
      find('.customer-results').querySelectorAll('[data-customer]').forEach(button=>{button.onclick=()=>openCustomer(result.customers[Number(button.dataset.customer)])});
      const max=Math.max(1,Math.ceil(data.total/30));
      const pagination=find('.customer-pagination');
      pagination.innerHTML=max===1?'':'<button type="button" data-prev>上一页</button><span>'+data.page+' / '+max+'</span><button type="button" data-next>下一页</button>';
      for(const [selector,offset,disabled] of [['[data-prev]',-1,data.page===1],['[data-next]',1,data.page===max]]){
        const button=pagination.querySelector(selector);
        if(button){button.disabled=disabled;button.onclick=()=>void load(data.page+offset)}
      }
    }catch(error){if(current===revision)msg.textContent=error.message||'客户读取失败。'}
  }

  function openCustomer(customer) {
    const editable=!customer||customer.canEdit;
    const legacy=customer?.legacy||{};
    const labels={code:'客户代码',alias:'客户简称',phone:'电话',country:'国家／地区',region:'所属地区',originalSource:'富通来源',category:'客户种类',type:'客户类型'};
    const details=Object.entries(labels).filter(([key])=>legacy[key]).map(([key,label])=>'<dt>'+label+'</dt><dd>'+escape(legacy[key])+'</dd>').join('');
    dialog.innerHTML='<form><button type="button" class="x" aria-label="关闭">×</button><h2>'+(!customer?'新增客户':editable?'编辑客户':'客户详情')+'</h2>'+
      (customer?'<p>'+escape(customer.owner)+' · '+escape(customerDate(customer.created_at))+'</p>':'')+
      '<fieldset '+(editable?'':'disabled')+'><label>客户名称 *<input name="name" required maxlength="1000" value="'+escape(customer?.name)+'"></label>'+
      '<label>邮箱 *<input name="email" type="email" required maxlength="254" value="'+escape(customer?.email.split('\n')[0])+'"></label>'+
      (customer?.email.includes('\n')?'<p>其他邮箱 '+escape(customer.email.split('\n').slice(1).join('，'))+'</p>':'')+
      '<label>客户来源 *<select name="source" required><option value="">请选择</option>'+sources.map(source=>'<option'+(customer?.source===source?' selected':'')+'>'+source+'</option>').join('')+'</select></label>'+
      '<label>意向产品<input name="product" maxlength="2000" value="'+escape(customer?.product)+'"></label>'+
      '<label>备注<textarea name="notes" maxlength="8000">'+escape(customer?.notes)+'</textarea></label></fieldset>'+
      (details?'<dl>'+details+'</dl>':'')+'<p class="error" role="alert"></p>'+(editable?'<button type="submit" class="primary">保存客户</button>':'')+'</form>';
    const form=dialog.querySelector('form');
    form.querySelector('.x').onclick=()=>dialog.close();
    if(editable)form.onsubmit=async event=>{
      event.preventDefault();
      const button=form.querySelector('[type=submit]'), error=form.querySelector('.error');
      button.disabled=true;
      error.textContent='';
      const fields={...Object.fromEntries(new FormData(form)),id:customer?.id||''};
      try{
        let response=await request('save',fields);
        if(response.conflict==='name'){
          if(!window.confirm('已有相同名称的客户。确认是不同客户后再继续保存。'))return;
          response=await request('save',{...fields,confirm_name:true});
        }
        if(!response.id)throw Error('客户保存失败。');
        dialog.close();
        await load(customer?result.page:1);
      }catch(caught){error.textContent=caught.message||'客户保存失败。'}
      finally{button.disabled=false}
    };
    dialog.showModal();
  }
  await load(1);
}
