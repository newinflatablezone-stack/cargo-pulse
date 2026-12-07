import { productRowHtml } from './order-products.js';
import { addDecimal } from './weekly-report.js';
import './finance-orders.css';

const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[char]));

function totalCost(productCost, blowerCost, allowPartial=false) {
  const values=[productCost,blowerCost].map(value=>String(value??'').trim()).filter(Boolean);
  if(values.length<(allowPartial?1:2)||values.some(value=>!/^\d+(?:\.\d+)?$/.test(value)))return '—';
  return addDecimal(values);
}

function productFacts(product) {
  const equipment = (product.equipment || []).map(item => {
    const model=item.model_label||[item.type||'气泵／风机',item.watts&&`${item.watts} W`].filter(Boolean).join(' ');
    const details=[model,item.quantity&&`${item.quantity} 台`].filter(Boolean).join(' · ');
    const missing=item.quantity==null||item.watts==null;
    return `<span>${escape(details)}${missing?' <small>待跟单填写</small>':''}</span>`;
  }).join('');
  const inferredBlowers=product.blower_count>0 && !(product.equipment||[]).some(item=>item.type==='风机'&&item.quantity!=null);
  return `<dl class="finance-order-facts">
    <div><dt>供应商</dt><dd>${escape(product.supplier || '未分配')}</dd></div>
    <div><dt>气泵／风机</dt><dd class="finance-equipment">${equipment||(product.equipment_excluded?'—':'待确认')}</dd></div>
    ${inferredBlowers?`<div><dt>风机数量</dt><dd>${escape(product.blower_count)} 台 <small>按产品数量</small></dd></div>`:''}
  </dl>`;
}

export function mountFinanceOrders(root,{api,onExit,exitLabel='退出',loadProductImages}) {
  root.innerHTML=`<header class="finance-header"><strong>财务订单</strong><button type="button" data-finance-exit>${escape(exitLabel)}</button></header>
  <main class="finance-page" data-finance-page>
    <form class="finance-search">
      <input name="query" type="search" aria-label="搜索订单" placeholder="搜索订单号或产品名称" maxlength="120">
      <button type="submit">搜索</button>
      <label class="finance-supplier-filter">供应商<select name="supplier" disabled><option value="">全部供应商</option></select></label>
    </form>
    <div class="finance-list-info"><p class="finance-status" role="status"></p></div>
    <div class="finance-table-scroll"></div>
    <nav class="finance-pages" aria-label="财务订单分页"></nav>
  </main>`;
  const page=root.querySelector('[data-finance-page]');
  const search=page.querySelector('.finance-search'), status=page.querySelector('.finance-status');
  const supplierSelect=search.elements.supplier;
  const list=page.querySelector('.finance-table-scroll'), pagination=page.querySelector('.finance-pages');
  const request=(action,fields)=>api('/rest/v1/rpc/finance_orders',{method:'POST',body:JSON.stringify({action,...fields})});
  const pendingOrderSaves=new Map();
  let revision=0, query='', supplier='';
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
      const result=await request('list',{page:pageNumber,query,supplier});
      if(!page.isConnected||current!==revision)return;
      const suppliers = new Set(result.supplier_options || []);
      if(supplier)suppliers.add(supplier);
      supplierSelect.innerHTML='<option value="">全部供应商</option>'+
        [...suppliers].map(name=>`<option value="${escape(name)}">${escape(name)}</option>`).join('');
      supplierSelect.value=supplier;
      supplierSelect.disabled=false;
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
      list.innerHTML=result.orders.length?`<table><thead><tr><th>订单号</th><th>供应商及配件</th><th>订单内容</th><th>产品成本</th></tr></thead>
      ${result.orders.map((order,index)=>`<tbody class="finance-order-group">
      ${order.products.map((product,productIndex)=>{
        const line=order.product_cost_rows[productIndex];
        const multi=order.products.length>1;
        const legacyTotal=multi?totalCost(order.costs.product_cost,order.costs.blower_cost,true):'—';
        return `<tr data-finance-order="${index}" data-finance-product="${productIndex}">
        ${productIndex===0?`<th scope="rowgroup" rowspan="${order.products.length}">
          ${escape(order.order_no)}
          <span class="finance-order-date"><small>下单日期</small>${escape(order.order_date || '—')}</span>
          ${order.freight_cost!=null?`<span class="finance-order-date"><small>运费（人民币）</small>${escape(order.freight_cost)}</span>`:''}
          ${multi?`<div class="finance-order-total"><span>订单总成本</span><output data-finance-order-total>${escape(order.total_cost??'待填齐')}</output>
            ${legacyTotal==='—'?'':`<small>原整单成本 ${legacyTotal}</small>`}</div>`:''}
        </th>`:''}
        <td class="finance-order-meta">${productFacts(product)}</td>
        <td class="finance-products">${productRowHtml(product,productIndex,{showSupplierAndEquipment:false})}</td>
        <td><form class="finance-cost">
          ${costLabel('product_cost','产品成本',line.costs.product_cost)}
          <div class="finance-equipment-cost"><span>气泵／风机成本</span><output data-finance-equipment-cost>${escape(line.costs.blower_cost??'待确认')}</output></div>
          <button type="submit" class="primary">保存</button>
          <div class="finance-cost-total"><span>${multi?'本项小计':'总成本'}</span><output data-finance-line-total aria-label="${multi?'本项小计':'总成本'}">${totalCost(line.costs.product_cost,line.costs.blower_cost)}</output></div>
          <p role="status"></p>
        </form></td></tr>`;
      }).join('')}</tbody>`).join('')}</table>`:'<p>没有符合条件的订单。</p>';
      list.querySelectorAll('[data-finance-order]').forEach(row=>{
        const order=result.orders[Number(row.dataset.financeOrder)];
        const line=order.product_cost_rows[Number(row.dataset.financeProduct)];
        const form=row.querySelector('form'), button=form.querySelector('button'), message=form.querySelector('p');
        const orderTotal=row.closest('tbody').querySelector('[data-finance-order-total]');
        const output=form.querySelector('[data-finance-line-total]');
        const equipmentCost=form.querySelector('[data-finance-equipment-cost]');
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
            equipmentCost.value=saved.blower_cost??'待确认';
            refreshTotal();
            if(orderTotal)orderTotal.value=total_cost??'待填齐';
            message.className='';
            message.textContent='已保存';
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
    void load(1);
  }
  search.onsubmit=event=>{event.preventDefault();applyFilters()};
  supplierSelect.onchange=applyFilters;
  void load(1);
}
