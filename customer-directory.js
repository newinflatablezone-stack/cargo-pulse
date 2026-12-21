import './customer-directory.css';

const sources=['询盘','下单未付','电话','AI','其他'];
const otherSourceDetail=legacy=>legacy.sourceDetail||(!sources.includes(legacy.originalSource)?legacy.originalSource:'')||'';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const calendarDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit'});
const customerDate=value=>value.includes('T')?calendarDate.format(new Date(value)):value;
const emailRow=(value='',editable=true)=>'<div class="customer-email-row"><input name="email" type="email" required maxlength="254" value="'+escape(value)+'">'+
  (editable?'<button type="button" class="customer-email-button" data-remove-email>移除</button>':'')+'</div>';

export async function mountCustomerDirectory(page,{api,onClose}) {
  page.innerHTML='<section class="customer-directory"><div class="customer-heading"><div><button type="button" class="customer-back">← 订单中心</button><h1>客户管理</h1></div><button type="button" class="primary customer-add" disabled>新增客户</button></div><form class="customer-search"><input name="query" aria-label="搜索客户" placeholder="搜索名称、邮箱、电话或产品" maxlength="200"><select name="owner" aria-label="负责人" hidden></select>'+
    '<label>录入日期从<input type="date" name="dateFrom"></label><label>至<input type="date" name="dateTo" aria-label="录入截止日期"></label>'+
    '<select name="sort" aria-label="录入日期排序"><option value="newest">最新优先</option><option value="oldest">最旧优先</option></select>'+
    '<button type="submit">搜索</button><button type="button" data-clear-dates>清除日期</button></form><p class="customer-message" role="status"></p><div class="customer-results"></div><div class="customer-pagination"></div><dialog class="customer-dialog" aria-labelledby="customer-dialog-title"></dialog></section>';
  const find=selector=>page.querySelector(selector), search=find('.customer-search'), msg=find('.customer-message');
  const dialog=find('.customer-dialog');
  const request=(action,data={})=>api('/rest/v1/rpc/customer_directory',{method:'POST',body:JSON.stringify({action,...data})});
  let result, filters={}, revision=0;
  find('.customer-back').onclick=onClose;
  find('.customer-add').onclick=()=>openCustomer();
  const {dateFrom,dateTo,owner,sort}=search.elements;
  function applyFilters(){
    if(dateFrom.value && dateTo.value && dateFrom.value>dateTo.value){
      ++revision;
      msg.textContent='开始日期不能晚于结束日期。';
      return;
    }
    filters={query:search.elements.query.value.trim(),owner:owner.value,dateFrom:dateFrom.value,dateTo:dateTo.value,sort:sort.value};
    void load(1);
  }
  search.onsubmit=event=>{event.preventDefault();applyFilters()};
  for(const control of [owner,dateFrom,dateTo,sort])control.onchange=applyFilters;
  find('[data-clear-dates]').onclick=()=>{dateFrom.value=dateTo.value='';applyFilters()};

  async function load(pageNumber) {
    const current=++revision;
    msg.textContent='正在读取客户…';
    try{
      const data=await request('list',{page:pageNumber,...filters});
      if(current!==revision||!page.isConnected)return;
      result=data;
      msg.textContent='共 '+data.total+' 位客户';
      find('.customer-add').disabled=false;
      search.elements.owner.hidden=!data.canViewAll;
      search.elements.owner.innerHTML='<option value="">全部负责人</option>'+data.owners.map(name=>'<option>'+escape(name)+'</option>').join('');
      owner.value=filters.owner||'';
      find('.customer-results').innerHTML=data.customers.length
        ? '<table><thead><tr><th>客户名称</th><th>邮箱</th><th>来源</th><th>负责人</th><th>录入日期</th><th>意向产品／备注</th></tr></thead><tbody>'+data.customers.map((row,index)=>
          '<tr><td><button type="button" data-customer="'+index+'">'+escape(row.name)+'</button></td><td>'+escape(row.email||'—')+'</td><td>'+escape(row.source==='其他'&&otherSourceDetail(row.legacy)||row.source)+'</td><td>'+escape(row.owner)+'</td><td>'+escape(customerDate(row.created_at))+'</td><td><div class="customer-summary">'+escape(row.product||row.notes||'—')+'</div></td></tr>').join('')+'</tbody></table>'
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
    const canDelete=customer&&result?.canDelete;
    const legacy=customer?.legacy||{};
    const sourceDetail=customer?.source==='其他'?otherSourceDetail(legacy):'';
    const showSourceDetail=customer?.source==='其他'&&(editable||sourceDetail);
    const labels={code:'客户代码',alias:'客户简称',region:'所属地区',originalSource:'富通来源',category:'客户种类',type:'客户类型'};
    const details=Object.entries(labels).filter(([key])=>legacy[key]&&(key!=='originalSource'||legacy[key]!==sourceDetail)).map(([key,label])=>'<dt>'+label+'</dt><dd>'+escape(legacy[key])+'</dd>').join('');
    const disabled=editable?'':' disabled';
    const emails=customer?.email.split('\n')||[];
    const productNotes=[customer?.product,customer?.notes].filter(Boolean).join('\n');
    dialog.innerHTML='<form class="customer-form"><div class="customer-form-header"><div><h2 id="customer-dialog-title">'+
      (!customer?'新增客户':editable?'编辑客户':'客户详情')+'</h2>'+
      (customer?'<p>'+escape(customer.owner)+' · '+escape(customerDate(customer.created_at))+'</p>':'')+
      '</div><button type="button" class="customer-form-close" data-close aria-label="关闭">×</button></div>'+
      '<div class="customer-form-body"><fieldset'+disabled+'><legend>客户信息</legend><div class="customer-form-grid">'+
      '<label>客户名称 <span aria-hidden="true">*</span><input name="name" required maxlength="1000" value="'+escape(customer?.name)+'" autofocus></label>'+
      '<label>客户来源 <span aria-hidden="true">*</span><select name="source" required><option value="">请选择</option>'+sources.map(source=>'<option'+(customer?.source===source?' selected':'')+'>'+source+'</option>').join('')+'</select></label>'+
      '<label class="customer-form-wide"'+(showSourceDetail?'':' hidden')+'>具体来源 <span aria-hidden="true">*</span><input name="source_detail" maxlength="2000" placeholder="例如老客户推荐、展会或社交媒体" value="'+escape(sourceDetail)+'"'+(showSourceDetail?' required':' disabled')+'></label>'+
      '<div class="customer-form-wide customer-email-group" role="group" aria-labelledby="customer-email-label"><div id="customer-email-label">邮箱 <span aria-hidden="true">*</span></div><div data-email-rows>'+
      (emails.length?emails:['']).map(email=>emailRow(email,editable)).join('')+'</div>'+
      (editable?'<button type="button" class="customer-email-button" data-add-email>＋ 添加邮箱</button>':'')+'</div>'+
      '</div></fieldset><fieldset'+disabled+'><legend>选填信息</legend><div class="customer-form-grid">'+
      '<label>电话<input name="phone" type="tel" maxlength="2000" value="'+escape(legacy.phone)+'"></label>'+
      '<label>国家／地区<input name="country" maxlength="2000" value="'+escape(legacy.country)+'"></label>'+
      '<label class="customer-form-wide">意向产品／备注<textarea name="product_notes" rows="4" maxlength="10001">'+escape(productNotes)+'</textarea></label>'+
      '</div></fieldset>'+(details?'<dl>'+details+'</dl>':'')+'<p class="error" role="alert"></p></div>'+
      '<div class="customer-form-footer">'+(canDelete?'<button type="button" class="danger customer-delete" data-delete-customer>删除客户</button>':'')+
      '<button type="button" class="customer-form-cancel" data-close>'+(editable?'取消':'关闭')+'</button>'+
      (editable?'<button type="submit" class="primary">保存客户</button>':'')+'</div></form>';
    const form=dialog.querySelector('form');
    const emailRows=form.querySelector('[data-email-rows]');
    const addEmail=form.querySelector('[data-add-email]');
    function updateEmailRows(){
      const rows=[...emailRows.children];
      if(addEmail)addEmail.disabled=rows.length>=25;
      rows.forEach((row,index)=>{
        row.querySelector('input').setAttribute('aria-label','邮箱 '+(index+1));
        const remove=row.querySelector('[data-remove-email]');
        if(remove){
          remove.hidden=rows.length===1;
          remove.setAttribute('aria-label','移除邮箱 '+(index+1));
        }
      });
    }
    if(addEmail){
      addEmail.onclick=()=>{
        emailRows.insertAdjacentHTML('beforeend',emailRow());
        updateEmailRows();
        emailRows.lastElementChild.querySelector('input').focus();
      };
      emailRows.onclick=event=>{
        const remove=event.target.closest('[data-remove-email]');
        if(!remove||emailRows.children.length===1)return;
        const row=remove.closest('.customer-email-row');
        const next=row.nextElementSibling||row.previousElementSibling;
        row.remove();
        updateEmailRows();
        next.querySelector('input').focus();
      };
    }
    updateEmailRows();
    if(editable)form.elements.source.onchange=()=>{
      const field=form.elements.source_detail;
      const other=form.elements.source.value==='其他';
      field.closest('label').hidden=field.disabled=!other;
      field.required=other;
    };
    form.querySelectorAll('[data-close]').forEach(button=>{button.onclick=()=>dialog.close()});
    const deleteButton=form.querySelector('[data-delete-customer]');
    const saveButton=form.querySelector('[type=submit]');
    const error=form.querySelector('.error');
    function setPending(pending) {
      if(deleteButton)deleteButton.disabled=pending;
      if(saveButton)saveButton.disabled=pending;
    }
    if(deleteButton)deleteButton.onclick=async()=>{
      if(deleteButton.disabled)return;
      const identity=[customer.name,customer.owner,emails[0]].filter(Boolean).join('\n');
      if(!window.confirm('确认删除以下客户？\n\n'+identity))return;
      setPending(true);
      error.textContent='';
      try{
        const response=await request('delete',{id:customer.id});
        if(!response.deleted)throw Error('客户删除失败。');
        if(dialog.contains(form))dialog.close();
        await load(result.page);
      }catch(caught){error.textContent=caught.message||'客户删除失败。'}
      finally{setPending(false)}
    };
    if(editable)form.onsubmit=async event=>{
      event.preventDefault();
      if(saveButton.disabled)return;
      setPending(true);
      error.textContent='';
      const data=new FormData(form);
      const fields={...Object.fromEntries(data),id:customer?.id||'',emails:data.getAll('email')};
      delete fields.email;
      try{
        const response=await request('save',fields);
        if(!response.id)throw Error('客户保存失败。');
        dialog.close();
        await load(customer?result.page:1);
      }catch(caught){error.textContent=caught.message||'客户保存失败。'}
      finally{setPending(false)}
    };
    dialog.showModal();
  }
  await load(1);
}
