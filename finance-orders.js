import { productRowHtml } from './order-products.js';
import { addDecimal } from './weekly-report.js';
import './finance-orders.css';

const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[char]));

function financeSupplierHtml(product,order) {
  if(product.supplier)return escape(product.supplier);
  const names=order.suppliers||[];
  if(names.length===1)return escape(names[0]);
  if(names.length>1)return '<small>整单工厂</small>'+escape(names.join('、'))+'<small>本项待核对</small>';
  return '未分配';
}

function totalCost(productCost, blowerCost, allowPartial=false) {
  const values=[productCost,blowerCost].map(value=>String(value??'').trim()).filter(Boolean);
  if(values.length<(allowPartial?1:2)||values.some(value=>!/^\d+(?:\.\d+)?$/.test(value)))return '—';
  return addDecimal(values);
}

export function mountFinanceOrders(root,{api,onExit,exitLabel='退出',loadProductImages}) {
  root.innerHTML=`<header class="finance-header"><strong>财务订单</strong><button type="button" data-finance-exit>${escape(exitLabel)}</button></header>
  <main class="finance-page" data-finance-page>
    <form class="finance-search">
      <div class="finance-filter-row">
        <input name="query" type="search" aria-label="搜索订单" placeholder="订单号、工厂单号或产品名称" maxlength="120">
        <label class="finance-supplier-filter">供应商<select name="supplier" disabled><option value="">全部供应商</option></select></label>
      </div>
      <div class="finance-filter-row">
        <label class="finance-supplier-filter">下单时间<select name="period"><option value="">全部月份</option><option value="custom">自定义时间</option></select></label>
        <div class="finance-filter-row finance-date-range" hidden>
          <label>开始日期<input name="date_from" type="date" disabled></label>
          <label>结束日期<input name="date_to" type="date" disabled></label>
        </div>
        <button type="submit">查询</button>
      </div>
    </form>
    <div class="finance-list-info">
      <div class="finance-cost-filters" role="group" aria-label="成本填写状态">
        <button type="button" data-cost-status="filled" aria-pressed="false">已填成本</button>
        <button type="button" data-cost-status="unfilled" aria-pressed="true">未填成本</button>
      </div>
      <p class="finance-status" role="status"></p>
      <small>仅显示下单满 7 天且已填运费的订单，按下单日期从旧到新排列</small>
    </div>
    <div class="finance-table-scroll"></div>
    <nav class="finance-pages" aria-label="财务订单分页"></nav>
  </main>`;
  const page=root.querySelector('[data-finance-page]');
  const search=page.querySelector('.finance-search'), status=page.querySelector('.finance-status');
  const {supplier:supplierSelect,period:periodSelect,date_from:fromInput,date_to:toInput}=search.elements;
  const dateRange=search.querySelector('.finance-date-range');
  const costButtons=page.querySelectorAll('[data-cost-status]');
  const list=page.querySelector('.finance-table-scroll'), pagination=page.querySelector('.finance-pages');
  const request=(action,fields)=>api('/rest/v1/rpc/finance_orders',{method:'POST',body:JSON.stringify({action,...fields})});
  const pendingOrderSaves=new Map();
  let revision=0, query='', supplier='', dateFilter={}, costStatus='unfilled';
  let imageObserver;
  root.querySelector('[data-finance-exit]').onclick=()=>{
    imageObserver?.disconnect();
    onExit();
  };

  function costLabel(name,label,value) {
    return `<label>${label}<input name="${name}" inputmode="decimal" value="${escape(value)}" maxlength="16" autocomplete="off"></label>`;
  }

  async function load(pageNumber) {
    const current=++revision;
    status.textContent='正在读取订单…';
    try {
      const result=await request('list',{page:pageNumber,query,supplier,...dateFilter,cost_status:costStatus});
      if(!page.isConnected||current!==revision)return;
      const suppliers = new Set(result.supplier_options || []);
      if(supplier)suppliers.add(supplier);
      supplierSelect.innerHTML='<option value="">全部供应商</option>'+
        [...suppliers].map(name=>`<option value="${escape(name)}">${escape(name)}</option>`).join('');
      supplierSelect.value=supplier;
      supplierSelect.disabled=false;
      const selectedPeriod=periodSelect.value;
      const months=new Set(result.month_options||[]);
      if(selectedPeriod&&selectedPeriod!=='custom')months.add(selectedPeriod);
      periodSelect.innerHTML='<option value="">全部月份</option>'+
        [...months].sort().reverse().map(month=>`<option value="${escape(month)}">${escape(month.slice(0,4))} 年 ${Number(month.slice(5))} 月</option>`).join('')+
        '<option value="custom">自定义时间</option>';
      periodSelect.value=selectedPeriod;
      status.textContent=`共 ${result.total} 个订单`;
      imageObserver?.disconnect();
      imageObserver=typeof IntersectionObserver==='function'?new IntersectionObserver((entries,observer)=>{
        for(const entry of entries){
          if(!entry.isIntersecting)continue;
          const product=entry.target;
          observer.unobserve(product);
          const row=product.closest('[data-finance-order]');
          if(product.isConnected&&row)void loadProductImages(product,result.orders[Number(row.dataset.financeOrder)]);
        }
      },{rootMargin:'180px 0px'}):null;
      list.innerHTML=result.orders.length?`<table><thead><tr><th>订单号</th><th>供应商</th><th>订单内容</th><th>产品成本</th></tr></thead>
      ${result.orders.map((order,index)=>`<tbody class="finance-order-group">
      ${order.products.map((product,productIndex)=>{
        const line=order.product_cost_rows[productIndex];
        const multi=order.products.length>1;
        const legacyTotal=multi?totalCost(order.costs.product_cost,order.costs.blower_cost,true):'—';
        return `<tr data-finance-order="${index}" data-finance-product="${productIndex}">
        ${productIndex===0?`<th scope="rowgroup" rowspan="${order.products.length}">
          ${escape(order.order_no)}
          <span class="finance-order-date"><small>工厂单号</small>${escape(order.factory_order_no || '—')}</span>
          <span class="finance-order-date"><small>下单日期</small>${escape(order.order_date || '—')}</span>
          ${order.freight_cost!=null?`<span class="finance-order-date"><small>运费（人民币）</small>${escape(order.freight_cost)}</span>`:''}
          ${multi?`<div class="finance-order-total"><span>订单总成本</span><output data-finance-order-total>${escape(order.total_cost??'待填齐')}</output>
            ${legacyTotal==='—'?'':`<small>原整单成本 ${legacyTotal}</small>`}</div>`:''}
        </th>`:''}
        <td class="finance-order-supplier"><span>供应商</span>${financeSupplierHtml(product,order)}</td>
        <td class="finance-products">${productRowHtml(product,productIndex,{showSupplierAndEquipment:false})}</td>
        <td><form class="finance-cost">
          ${costLabel('product_cost','产品成本',line.costs.product_cost)}
          <button type="submit" class="primary">保存</button>
          <div class="finance-cost-total"><span>${multi?'本项小计':'总成本'}</span><output data-finance-line-total aria-label="${multi?'本项小计':'总成本'}">${totalCost(line.costs.product_cost,line.costs.blower_cost)}</output></div>
          <p role="status"></p>
        </form></td></tr>`;
      }).join('')}</tbody>`).join('')}</table>`:'<p>没有符合条件的订单。</p>';
      const rows=list.querySelectorAll('[data-finance-order]');
      const orderForRow=row=>result.orders[Number(row.dataset.financeOrder)];
      const costForRow=row=>orderForRow(row).product_cost_rows[Number(row.dataset.financeProduct)];
      const hasUnsavedCosts=()=>[...rows].some(row=>
        row.querySelector('[name=product_cost]').value!==String(costForRow(row).costs.product_cost??''));
      rows.forEach(row=>{
        const order=orderForRow(row);
        const line=costForRow(row);
        const form=row.querySelector('form'), button=form.querySelector('button'), message=form.querySelector('p');
        const orderTotal=row.closest('tbody').querySelector('[data-finance-order-total]');
        const output=form.querySelector('[data-finance-line-total]');
        const refreshTotal=()=>{output.value=totalCost(form.elements.product_cost.value,line.costs.blower_cost)};
        form.addEventListener('input',refreshTotal);
        for(const product of row.querySelectorAll('.order-product-row')){
          if(imageObserver)imageObserver.observe(product);
          else void loadProductImages(product,order);
        }
        form.onsubmit=async event=>{
          event.preventDefault();
          if(button.disabled)return;
          button.disabled=true;
          message.textContent='';
          const fields=Object.fromEntries(new FormData(form));
          const prior=pendingOrderSaves.get(order.id) || Promise.resolve();
          const pending=prior.catch(()=>{}).then(()=>request('save',{id:order.id,product_key:line.key,...fields}));
          pendingOrderSaves.set(order.id,pending);
          try{
            const {total_cost,...saved}=await pending;
            line.costs=saved;
            if(form.elements.product_cost.value===fields.product_cost)form.elements.product_cost.value=saved.product_cost??'';
            refreshTotal();
            if(orderTotal)orderTotal.value=total_cost??'待填齐';
            message.className='';
            message.textContent='已保存';
            const filled=order.product_cost_rows.every(item=>item.costs.product_cost!=null && item.costs.product_cost!=='');
            if (costStatus && filled!==(costStatus==='filled') && current===revision &&
                pendingOrderSaves.size===1 && pendingOrderSaves.get(order.id)===pending && !hasUnsavedCosts()) {
              void load(result.page);
            }
          }catch(error){
            message.className='error';
            message.textContent=error.message||'保存失败';
          }finally{
            if(pendingOrderSaves.get(order.id)===pending)pendingOrderSaves.delete(order.id);
            button.disabled=false;
          }
        };
      });
      const last=Math.max(1,Math.ceil(result.total/30));
      pagination.innerHTML=last===1?'':`<button type="button" data-finance-prev ${result.page===1?'disabled':''}>上一页</button><span>${result.page} / ${last}</span><button type="button" data-finance-next ${result.page===last?'disabled':''}>下一页</button>`;
      if(last>1){
        pagination.querySelector('[data-finance-prev]').onclick=()=>void load(result.page-1);
        pagination.querySelector('[data-finance-next]').onclick=()=>void load(result.page+1);
      }
    }catch(error){if(page.isConnected&&current===revision)status.textContent=error.message||'订单读取失败'}
  }

  function applyFilters(){
    query=search.elements.query.value.trim();
    supplier=supplierSelect.value;
    dateFilter=periodSelect.value==='custom'
      ? {date_from:fromInput.value,date_to:toInput.value}
      : {month:periodSelect.value};
    void load(1);
  }
  function validateDateRange(){
    toInput.setCustomValidity(!dateRange.hidden && fromInput.value && toInput.value && fromInput.value>toInput.value
      ? '结束日期必须等于或晚于开始日期' : '');
  }
  search.onsubmit=event=>{
    event.preventDefault();
    validateDateRange();
    if(search.reportValidity())applyFilters();
  };
  fromInput.oninput=toInput.oninput=validateDateRange;
  periodSelect.onchange=()=>{
    dateRange.hidden=periodSelect.value!=='custom';
    fromInput.disabled=toInput.disabled=dateRange.hidden;
    fromInput.required=toInput.required=!dateRange.hidden;
    validateDateRange();
    if(dateRange.hidden)applyFilters();
    else fromInput.focus();
  };
  supplierSelect.onchange=()=>{
    supplier=supplierSelect.value;
    void load(1);
  };
  for(const button of costButtons){
    button.onclick=()=>{
      costStatus=button.dataset.costStatus===costStatus?'':button.dataset.costStatus;
      for(const option of costButtons)option.setAttribute('aria-pressed',String(option.dataset.costStatus===costStatus));
      void load(1);
    };
  }
  void load(1);
}
