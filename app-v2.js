import {mountOrderProductEditor,productRowsHtml,bindManualWorkmanship} from './order-products.js';
import {appendShopifyImages} from './shopify-intake.js';
import {mountCustomerDirectory} from './customer-directory.js';
import {mountFinanceOrders} from './finance-orders.js';
import {activeForwarderRange,mountForwarderDateFilter} from './forwarder-analysis-filter.js';
import {orderWithinForwarderRange,singaporeToday} from './forwarder-analysis-dates.mjs';
import {mountIssueHome,mountIssueOrder} from './order-issues.js';
import {bindManualFactorySuggestion,MANUAL_FACTORY_LABEL} from './factory-suggestions.js';
import "./style-v2.css";
import "./workmanship.css";
import "./notifications.css";
import "./product-image-delete.css";
import "./product-name-rule.css";
import {STEP_LABELS,deadlineAlertLevel,firstStep,nextStep,nextShipping,oceanTransitDays,effectiveStepDeadline,deadline,flowFor,overallDeadline,stageAlertLevel,orderAlertLevel,eventsWithinCurrentFlow,currentStageNumber,resetNumberStageNote,trackingFieldsOnEntry} from "./workflow.js?v=20260929-compat";
import {classifyDestination,MAINSTREAM_DESTINATIONS,normalizeDestination} from "./server/destination-risk.mjs?v=20261013-1";
import {extractCustomerContacts,customerInfoReminder} from "./server/customer-info.mjs?v=20261122-8";
import {productNameReminder} from "./product-name.mjs?v=20261123-3";
import {FACTORY_EXPORT_EMPTY_MESSAGE,canUseFactoryExport,factoryExportFilename,isFactoryExportable} from "./factory-order-export.js?v=20261122-10";
import {canOpenWeeklyReport,mountWeeklyReport,weeklyReportNavVisible} from "./weekly-report.js?v=20261123-1";

let cfg=readStoredConfig(),session=readStoredSession(),profile=null,orders=[],profiles=[],partners=[],imageRecords=[],eventRecords=[],activeEventRecords=[],factoryRecords=[],factoryFeatureReady=false,shipmentRecords=[],shipmentFeatureReady=false,alertFilter="all",statusFilter="active",partnerFilter="all",factoryFilter="all",businessFilter="all",orderSort="desc",searchQuery="",currentPage=1;
let userNotifications=[],notificationFresh=false,notificationEpoch=0,notificationMarkEpoch=0,notificationMarksInFlight=0,notificationWatchUserId='';
let imagesByOrderId=new Map(),eventsByOrderId=new Map(),activeEventsByOrderId=new Map(),factoriesByOrderId=new Map(),shipmentsByOrderId=new Map(),returningCustomerOrderIds=new Set();
const params=new URLSearchParams(location.search),registration=params.get('register'),inviteToken=params.get('invite');
const $=s=>document.querySelector(s), esc=v=>String(v??"").replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));
function orderQuantityLabel(order){return order?.quantity==null||order.quantity===''?'':order.quantity}
const SUPERVISOR_EMAIL='505863160@qq.com';
function isSupervisor(value=profile){const supervisor=String(value?.email||session?.user?.email||'').trim().toLowerCase()===SUPERVISOR_EMAIL;if(supervisor&&value)value.role='follower';return supervisor}
function storedSupervisorSession(){try{const value=JSON.parse(localStorage.getItem('cp_supervisor_session')||'null');return String(value?.user?.email||'').toLowerCase()===SUPERVISOR_EMAIL?value:null}catch{return null}}
async function impersonateUser(userId,email){if(!isSupervisor())throw Error('仅主管可以切换账号');localStorage.setItem('cp_supervisor_session',JSON.stringify(session));try{const next=await api('/rest/v1/rpc/impersonate_user',{method:'POST',body:JSON.stringify({target_user_id:userId})});session=null;saveSession(next);profile=null;orders=[];profiles=[];ordersReady=false;await refresh()}catch(error){localStorage.removeItem('cp_supervisor_session');throw error}}
async function returnToSupervisor(){const original=storedSupervisorSession();if(!original)throw Error('主管登录凭证已失效，请重新登录');session=null;saveSession(original);localStorage.removeItem('cp_supervisor_session');profile=null;orders=[];profiles=[];ordersReady=false;await refresh()}
function canFollowOrders(value=profile){return value?.role==='follower'||isSupervisor(value)}
const FOLLOWER_FACTORY_REQUIRED='请先选择并保存工厂，再创建订单。';
function followerFactorySaved(order){return Boolean(String(order?.factory_name||'').trim())}
function openFollowerCreate(o,detailDialog){if(!o||o.deleted_at||o.current_step!=='follower_create'||!canFollowOrders()||!followerFactorySaved(o))return false;openShopifyCreate(o,detailDialog);return true}
const factoryExportSelection=new Set();
let factoryExportProgress='';
function factoryExportCount(){let count=0;for(const id of factoryExportSelection){if(isFactoryExportable(orders.find(order=>String(order.id)===id)))count++}return count}
function downloadFactoryWorkbook(buffer,filename){const blob=new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function showFactoryExportProgress(message=''){
 factoryExportProgress=message;
 const button=$('#exportFactoryOrders');
 if(!button)return;
 button.disabled=Boolean(message);
 button.textContent=message||'导出工厂下单文件'+(factoryExportCount()?`（${factoryExportCount()}）`:'');
}
async function requestFactoryWorkbook(orderIds,signal,retried=false){
 const response=await fetch(cfg.url+'/storage/v1/factory-workbook',{
  method:'POST',signal,
  headers:{apikey:cfg.key,Authorization:'Bearer '+session?.access_token,'Content-Type':'application/json'},
  body:JSON.stringify({order_ids:orderIds})
 });
 if(response.status===401&&!retried&&session?.refresh_token){
  const refreshed=await new Promise((resolve,reject)=>{
   const cancel=()=>reject(signal.reason);
   if(signal.aborted){cancel();return}
   signal.addEventListener('abort',cancel,{once:true});
   renewSession().then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
  });
  if(refreshed)return requestFactoryWorkbook(orderIds,signal,true);
 }
 if(!response.ok){
  const body=await response.json().catch(()=>null);
  throw Error(body?.message||'导出失败，请稍后重试');
 }
 if(!response.headers.get('Content-Type')?.startsWith('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')){
  throw Error('服务器未返回工厂下单文件，请稍后重试');
 }
 return response;
}
async function exportSelectedFactoryOrders(){
 if(!canFollowOrders()||!canUseFactoryExport(profile))return;
 if(factoryExportProgress)return;
 const ids=orders.filter(order=>factoryExportSelection.has(String(order.id))&&isFactoryExportable(order)).map(order=>order.id);
 if(!ids.length){alert(FACTORY_EXPORT_EMPTY_MESSAGE);return}
 showFactoryExportProgress('正在生成工厂下单文件…');
 try{
  await downloadFactoryOrders(ids);
 }catch(error){alert(factoryWorkbookError(error))}
 finally{showFactoryExportProgress()}
}
async function downloadFactoryOrders(orderIds,filename=factoryExportFilename()){
 const response=await requestFactoryWorkbook(orderIds,AbortSignal.timeout(28_000));
 const failures=Number(response.headers.get('X-Factory-Image-Failures')||0);
 downloadFactoryWorkbook(await response.arrayBuffer(),filename);
 if(failures)alert('有 '+failures+' 张图片未能嵌入，请查看「图片明细」中的原因和可用链接。');
}
function factoryWorkbookError(error){
 return error.name==='TimeoutError'?'导出响应超时，请稍后重试。':error.message||'导出失败';
}
function bindFactoryOrderDownload(form,order){
 const button=form.querySelector('[data-download-factory-order]');
 const error=form.querySelector('.error');
 button.onclick=async()=>{
  if(button.disabled)return;
  button.disabled=true;
  error.textContent='';
  try{
   const filename=order.factory_order_no?`工厂下单-${order.factory_order_no}.xlsx`:undefined;
   await downloadFactoryOrders([order.id],filename);
  }catch(failure){error.textContent=factoryWorkbookError(failure)}
  finally{button.disabled=false}
 };
}
function normalizeForwarderName(value){const name=String(value??'').trim();return name.toLowerCase()==='mark'?'Mark':name==='嘉城'?'嘉诚':name}
function normalizeForwarderApiData(value,context=''){if(Array.isArray(value)){const rows=value.map(item=>normalizeForwarderApiData(item,context));if(context==='forwarder_scores'){const unique=new Map();rows.forEach(item=>{if(item?.name)unique.set(normalizeForwarderName(item.name),{...item,name:normalizeForwarderName(item.name)})});return [...unique.values()]}return rows}if(!value||typeof value!=='object')return value;for(const [key,child] of Object.entries(value))value[key]=normalizeForwarderApiData(child,key);if(Object.prototype.hasOwnProperty.call(value,'forwarder_name'))value.forwarder_name=normalizeForwarderName(value.forwarder_name);if(value.kind==='forwarder'&&Object.prototype.hasOwnProperty.call(value,'name'))value.name=normalizeForwarderName(value.name);if(context==='forwarder_scores'&&Object.prototype.hasOwnProperty.call(value,'name'))value.name=normalizeForwarderName(value.name);return value}
function normalizeForwarderApiOptions(options){if(typeof options?.body!=='string')return options;try{return {...options,body:JSON.stringify(normalizeForwarderApiData(JSON.parse(options.body)))}}catch{return options}}
function normalizeRuntimeConfig(value){const next={...(value||{})};if(next.url==='same-origin')next.url=location.origin;return next}
function readStoredConfig(){try{return normalizeRuntimeConfig(JSON.parse(localStorage.getItem('cp_config')||'{}'))}catch{return {}}}
function readStoredSession(){try{return JSON.parse(localStorage.getItem("cp_session")||"null")}catch(e){return null}}
function homeCacheKey(userId=session?.user?.id){return userId?'cp_home_owned_v1_'+userId:''}
function weeklyNavCacheKey(userId=session?.user?.id){const id=String(userId||'').trim();return id&&!id.includes('@')?'cp_weekly_nav_'+id:''}
function cachedWeeklyNav(userId=session?.user?.id){try{const key=weeklyNavCacheKey(userId);return Boolean(key&&localStorage.getItem(key)==='1')}catch{return false}}
function rememberWeeklyNav(userId=session?.user?.id){try{const key=weeklyNavCacheKey(userId);if(key)localStorage.setItem(key,canOpenWeeklyReport(profile,isSupervisor())?'1':'0')}catch{}}
function hydrateCachedHome(){try{Object.keys(localStorage).filter(key=>key.startsWith('cp_home_')).forEach(key=>localStorage.removeItem(key))}catch{}return false}
// Ownership may change between visits; never persist complete order snapshots.
function cacheHomeData(){return}

const thumbnailCache=new Map(),resourceDataCache=new Map();
let sessionRefreshTimer=null,sessionRenewPromise=null,pendingLiveSync=false,searchTimer=null,stageTransitionBusy=false;
let refreshRevision=0,homeRelationsReady=false,deliveryProofsReady=false,deliveryProofsError=false,homeRelationsPromise=null,ordersReady=false,ordersLoadError='';
let appMutationObservers=[];
function observeAppMutations(node,callback){const observer=new MutationObserver(callback);observer.observe(node,{childList:true,subtree:true});appMutationObservers.push(observer)}
function clearSession(){if(cfg.backend==='tencent-v1'&&session?.access_token)void fetch(cfg.url+'/auth/v1/logout',{method:'POST',keepalive:true,headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:session.refresh_token})}).catch(()=>{});clearTimeout(sessionRefreshTimer);sessionRefreshTimer=null;const key=homeCacheKey();if(key)localStorage.removeItem(key);localStorage.removeItem("cp_session");session=null}
function scheduleSessionRefresh(wait=30000){clearTimeout(sessionRefreshTimer);sessionRefreshTimer=setTimeout(async()=>{const ok=await renewSession();if(!ok&&session)scheduleSessionRefresh(30000)},Math.max(5000,wait))}
function saveSession(value){const previous=session||{};session={...previous,...value,refresh_token:value.refresh_token||previous.refresh_token,user:value.user||previous.user};if(!session.expires_at&&session.expires_in)session.expires_at=Math.floor(Date.now()/1000)+Number(session.expires_in);localStorage.setItem("cp_session",JSON.stringify(session));const expiresIn=session.expires_at?session.expires_at-Math.floor(Date.now()/1000):Number(session.expires_in||3600);scheduleSessionRefresh(Math.max(60000,(expiresIn-120)*1000))}
async function renewSession(){if(!session?.refresh_token)return false;if(sessionRenewPromise)return sessionRenewPromise;sessionRenewPromise=(async()=>{try{for(let attempt=0;attempt<2;attempt++){const stored=readStoredSession();if(stored?.refresh_token&&stored.refresh_token!==session?.refresh_token)session=stored;const tokenUsed=session?.refresh_token;if(!tokenUsed)return false;const r=await fetch(cfg.url+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:tokenUsed})});const d=await r.json().catch(()=>({}));if(r.ok&&d.access_token){saveSession(d);return true}const newest=readStoredSession();if((r.status===400||r.status===401)&&newest?.refresh_token&&newest.refresh_token!==tokenUsed){session=newest;continue}if(r.status===400||r.status===401){clearSession();profile=null;orders=[];return false}scheduleSessionRefresh(30000);return false}return false}catch(e){scheduleSessionRefresh(30000);return false}finally{sessionRenewPromise=null}})();return sessionRenewPromise}
window.addEventListener("storage",e=>{if(e.key!=="cp_session")return;const next=readStoredSession();if(next?.access_token){session=next;scheduleSessionRefresh(60000)}else if(!e.newValue){session=null;profile=null;orders=[];render()}});
document.addEventListener('click',event=>{if(event.target.closest?.('#logout'))localStorage.removeItem('cp_supervisor_session')});
window.addEventListener('popstate',()=>{render();if(!secondaryPageOpen())resumePendingLiveSync()});
async function api(path,opt={},retried=false){opt=normalizeForwarderApiOptions(opt);if(path.startsWith('/rest/v1/internal_resource_tables?')&&(!opt.method||opt.method.toUpperCase()==='GET'))opt={...opt,cache:'no-store'};let r=await fetch(cfg.url+path,{...opt,headers:{apikey:cfg.key,Authorization:`Bearer ${session?.access_token||cfg.key}`,"Content-Type":"application/json",Prefer:"return=representation",...opt.headers}});if(r.status===401&&!retried&&session?.refresh_token&&await renewSession())return api(path,opt,true);const d=normalizeForwarderApiData(await r.json().catch(()=>[]));if(!r.ok){const error=Error(d.message||d.msg||d.error||"操作失败");error.status=r.status;throw error}if(path.includes('/internal_resource_tables')&&String(opt.method||'GET').toUpperCase()!=='GET')resourceDataCache.clear();return d}
let forwarderNameMigrationPromise=null;
async function migrateLegacyForwarderName(){if(!session||!canFollowOrders())return;if(forwarderNameMigrationPromise)return forwarderNameMigrationPromise;forwarderNameMigrationPromise=(async()=>{const legacy=encodeURIComponent('嘉城'),canonical=encodeURIComponent('嘉诚'),now=new Date().toISOString(),jobs=[api('/rest/v1/orders?forwarder_name=eq.'+legacy,{method:'PATCH',body:JSON.stringify({forwarder_name:'嘉诚',updated_at:now})})];if(shipmentFeatureReady)jobs.push(api('/rest/v1/order_shipments?forwarder_name=eq.'+legacy,{method:'PATCH',body:JSON.stringify({forwarder_name:'嘉诚',updated_at:now})}));await Promise.allSettled(jobs);const [oldRows,newRows]=await Promise.all([api('/rest/v1/partners?kind=eq.forwarder&name=eq.'+legacy+'&select=*'),api('/rest/v1/partners?kind=eq.forwarder&name=eq.'+canonical+'&select=*')]);if(oldRows.length){if(newRows.length)await Promise.all(oldRows.map(row=>api('/rest/v1/partners?id=eq.'+row.id,{method:'DELETE'})));else{await api('/rest/v1/partners?id=eq.'+oldRows[0].id,{method:'PATCH',body:JSON.stringify({name:'嘉诚'})});if(oldRows.length>1)await Promise.all(oldRows.slice(1).map(row=>api('/rest/v1/partners?id=eq.'+row.id,{method:'DELETE'})))}}try{await updateForwarderAnalysisMeta(row=>({...row,forwarderScores:normalizeForwarderApiData(row.forwarderScores,'forwarder_scores')}))}catch(error){console.warn('货代评分名称迁移失败',error)}})();return forwarderNameMigrationPromise}
async function loadOrders(){try{return await api("/rest/v1/orders?select=*&order=order_date.desc,created_at.desc")}catch(error){if(![400,403,404].includes(error?.status))throw error;return api("/rest/v1/rpc/list_visible_orders",{method:"POST",body:"{}"})}}
async function loadHomeBootstrap(){return api('/rest/v1/rpc/home_bootstrap',{method:'POST',body:'{}'})}
async function loadHomeCore(){return api('/rest/v1/rpc/home_core',{method:'POST',body:'{}'})}
async function loadTencentHomeRelations(revision){try{const snapshot=await api('/rest/v1/rpc/home_relations',{method:'POST',body:'{}'});if(revision!==refreshRevision)return;imageRecords=snapshot.images||[];deliveryProofsReady=true;eventRecords=snapshot.tracking_events||[];activeEventRecords=snapshot.active_events||[];factoryRecords=snapshot.factories||[];shipmentRecords=snapshot.shipments||[];factoryFeatureReady=true;shipmentFeatureReady=true;homeRelationsReady=true;rebuildOrderIndexes();if(workInProgress()||secondaryPageOpen())pendingLiveSync=true;else render()}catch(error){console.warn('首页关联资料加载失败',error);if(revision===refreshRevision){homeRelationsReady=true;deliveryProofsError=true;renderDeliveryProofLoadState()}}}
function groupByOrderId(rows){const grouped=new Map();for(const row of rows){if(!grouped.has(row.order_id))grouped.set(row.order_id,[]);grouped.get(row.order_id).push(row)}return grouped}
function rebuildOrderIndexes(runMigrations=true){imagesByOrderId=groupByOrderId(imageRecords);eventsByOrderId=groupByOrderId(eventRecords);activeEventsByOrderId=groupByOrderId(activeEventRecords);factoriesByOrderId=groupByOrderId(factoryRecords);shipmentsByOrderId=groupByOrderId(shipmentRecords);returningCustomerOrderIds=new Set();const contacts=new Map(orders.map(order=>[order.id,extractCustomerContacts(order.customer_info)])),groups=new Map(),seenEmails=new Set(),seenPhones=new Set();for(const order of orders){const moment=orderMoment(order);if(!groups.has(moment))groups.set(moment,[]);groups.get(moment).push(order)}for(const moment of [...groups.keys()].sort()){const group=groups.get(moment);for(const order of group){const contact=contacts.get(order.id);if(contact.emails.some(value=>seenEmails.has(value))||contact.phones.some(value=>seenPhones.has(value)))returningCustomerOrderIds.add(order.id)}for(const order of group.filter(item=>!item.deleted_at)){const contact=contacts.get(order.id);contact.emails.forEach(value=>seenEmails.add(value));contact.phones.forEach(value=>seenPhones.add(value))}}}
async function allRows(path,pageSize=1000){const rows=[];for(let offset=0;;offset+=pageSize){const page=await api(path,{headers:{Range:`${offset}-${offset+pageSize-1}`,'Range-Unit':'items'}});rows.push(...page);if(page.length<pageSize)return rows}}
async function optionalRows(path){try{return {rows:await allRows(path),ready:true}}catch{return {rows:[],ready:false}}}
async function loadSupplementalHomeData(revision){try{const [nextProfiles,nextImages,nextEvents]=await Promise.all([api("/rest/v1/profiles?select=*&order=created_at"),allRows("/rest/v1/order_images?object_path=like.*delivery-proof-*&select=order_id,object_path,file_name,created_at&order=created_at"),allRows("/rest/v1/order_events?note=like.tracking%3A*&select=order_id,step_key,note,started_at,completed_at&order=started_at")]);if(revision!==refreshRevision)return;profiles=nextProfiles;imageRecords=nextImages;deliveryProofsReady=true;eventRecords=nextEvents;rebuildOrderIndexes();if(workInProgress()||secondaryPageOpen()){pendingLiveSync=true;return}render()}catch(error){console.warn('首页补充资料加载失败',error);if(revision===refreshRevision){deliveryProofsError=true;renderDeliveryProofLoadState()}}}
async function loadActiveHomeData(revision){try{const rows=await api("/rest/v1/order_events?completed_at=is.null&select=order_id,step_key,note,started_at,completed_at");if(revision!==refreshRevision)return;activeEventRecords=rows;rebuildOrderIndexes();if(workInProgress()||secondaryPageOpen())pendingLiveSync=true;else render()}catch(error){console.warn('当前步骤资料加载失败',error)}}
async function loadHomeRelations(revision){try{const [nextPartners,nextFactories,nextShipments]=await Promise.all([api("/rest/v1/partners?select=*&order=name"),optionalRows("/rest/v1/order_factories?select=*&order=created_at"),optionalRows("/rest/v1/order_shipments?select=*&order=created_at")]);if(revision!==refreshRevision)return;partners=nextPartners.filter(p=>p.active!==false);factoryRecords=nextFactories.rows;factoryFeatureReady=nextFactories.ready;shipmentRecords=nextShipments.rows;shipmentFeatureReady=nextShipments.ready;homeRelationsReady=true;rebuildOrderIndexes();if(workInProgress()||secondaryPageOpen())pendingLiveSync=true;else render();void loadSupplementalHomeData(revision)}catch(error){console.warn('首页关联资料加载失败',error);if(revision===refreshRevision){homeRelationsReady=true;deliveryProofsError=true;renderDeliveryProofLoadState()}}}
async function migrateLegacyReadyToShip(revision){if(profile?.role!=='follower')return;const legacy=orders.filter(o=>o.current_step==='ready_to_ship'&&!o.deleted_at);for(const o of legacy){const due=o.step_deadline||deadline(1);await api(`/rest/v1/orders?id=eq.${o.id}`,{method:'PATCH',body:JSON.stringify({current_step:'shipping_selection',step_deadline:due,updated_at:new Date().toISOString()})});await api(`/rest/v1/order_events?order_id=eq.${o.id}&completed_at=is.null&step_key=eq.ready_to_ship`,{method:'PATCH',body:JSON.stringify({step_key:'shipping_selection',deadline_at:due})});o.current_step='shipping_selection';o.step_deadline=due}}
let refreshInFlight=null;async function refresh(){if(refreshInFlight)return refreshInFlight;const task=(async()=>{notificationFresh=false;if(!session){refreshRevision++;ordersReady=true;ordersLoadError='';return render()}const revision=++refreshRevision;homeRelationsReady=false;deliveryProofsReady=false;deliveryProofsError=false;try{if(cfg.backend==='tencent-v1'){let snapshot;try{snapshot=await loadHomeCore()}catch(error){if(![400,404].includes(error?.status))throw error;snapshot=await loadHomeBootstrap()}if(revision!==refreshRevision)return;profile=snapshot.profile;rememberWeeklyNav();if(profile?.role==='finance'){orders=[];profiles=[];partners=[];ordersReady=true;ordersLoadError='';render();return}orders=snapshot.orders||[];profiles=snapshot.profiles||[];partners=snapshot.partners||[];ordersReady=true;ordersLoadError='';orders.sort((a,b)=>String(b.order_date).localeCompare(String(a.order_date))||String(b.created_at).localeCompare(String(a.created_at)));rebuildOrderIndexes();cacheHomeData();render();void migrateLegacyReadyToShip(revision).catch(error=>console.warn('历史步骤迁移失败',error));if(Object.prototype.hasOwnProperty.call(snapshot,'images')){imageRecords=snapshot.images||[];deliveryProofsReady=true;eventRecords=snapshot.tracking_events||[];activeEventRecords=snapshot.active_events||[];factoryRecords=snapshot.factories||[];shipmentRecords=snapshot.shipments||[];factoryFeatureReady=true;shipmentFeatureReady=true;homeRelationsReady=true;homeRelationsPromise=Promise.resolve();rebuildOrderIndexes();render()}else homeRelationsPromise=loadTencentHomeRelations(revision);return}const [nextProfile,nextOrders]=await Promise.all([api(`/rest/v1/profiles?id=eq.${session.user.id}&select=*`).then(x=>x[0]),loadOrders()]);if(revision!==refreshRevision)return;profile=nextProfile;rememberWeeklyNav();orders=nextOrders;ordersReady=true;ordersLoadError='';orders.sort((a,b)=>String(b.order_date).localeCompare(String(a.order_date))||String(b.created_at).localeCompare(String(a.created_at)));rebuildOrderIndexes();cacheHomeData();render();void loadActiveHomeData(revision);void migrateLegacyReadyToShip(revision).catch(error=>console.warn('历史步骤迁移失败',error));homeRelationsPromise=loadHomeRelations(revision)}catch(error){if(revision!==refreshRevision)return;ordersLoadError=error?.message||'订单读取失败';if(!orders.length)ordersReady=false;render();throw error}})();refreshInFlight=task;try{return await task}finally{if(refreshInFlight===task)refreshInFlight=null}}
function workInProgress(){return Boolean(document.querySelector("dialog[open],.internal-resource-modal.is-editing"))}
function secondaryPageOpen(){if(session&&(profile?.role||session.user?.role)==='finance')return true;const route=new URLSearchParams(location.search);return route.get('after-sales')==='1'||route.get('customers')==='1'||route.has('resource')||route.get('forwarder-analysis')==='1'||route.get('weekly-report')==='1'||route.get('profit-analysis')==='1'||Boolean(document.querySelector('main.internal-resource-page-shell,main.forwarder-analysis-page,main.weekly-report-page'))}
function resumePendingLiveSync(){pendingLiveSync=false}
document.addEventListener('click',async event=>{if(event.target.closest?.('.factory-export-check,#exportFactoryOrders,#selectFactoryOrdersPage'))return;const target=event.target.closest?.('.order-card[data-order],#newOrder,#partners');if(!target||homeRelationsReady||!homeRelationsPromise)return;event.preventDefault();event.stopImmediatePropagation();const orderId=target.dataset?.order,targetId=target.id;await homeRelationsPromise;if(!homeRelationsReady)return;const replacement=orderId?[...document.querySelectorAll('.order-card[data-order]')].find(card=>card.dataset.order===orderId):document.getElementById(targetId);replacement?.click()},true);
document.addEventListener('click',event=>{if(event.target.closest?.('.factory-export-check'))return;const card=event.target.closest?.('.order-card[data-order]');if(!card)return;const order=orders.find(row=>row.id===card.dataset.order);if(!order||!['ocean_tracking','last_mile_tracking'].includes(order.current_step))return;queueMicrotask(()=>{const button=$('#detail #advance');if(button)button.textContent=order.current_step==='ocean_tracking'?'填写海运单号并进入海上运输':'填写约车单号并进入目的地派送'})});
let configWatchTimer=null;
function startVersionWatch(){return}
function overdueDaysFor(value){if(!value)return 0;const today=new Date(),due=new Date(value);today.setHours(0,0,0,0);due.setHours(0,0,0,0);return Math.max(0,Math.round((today-due)/86400000))}
function overdueDays(o){return overdueDaysFor(effectiveStepDeadline(o))}
function shipmentDateFromOrder(o){if(o.shipped_at)return new Date(o.shipped_at);if(!o.step_deadline)return null;let days=null;if(o.current_step==='domestic_customs')days=o.sea_region==='europe'?14:10;if(o.current_step==='tracking')days=o.shipping_mode==='overseas_warehouse'&&o.overseas_method==='truck'?5:2;if(days==null)return null;const d=new Date(o.step_deadline);d.setDate(d.getDate()-days);return d}
function imageRowsForOrder(o){return imagesByOrderId.get(o.id)||[]}
function proofRecord(o){return imageRowsForOrder(o).find(x=>x.object_path.includes('/delivery-proof-'))}
function proofApplies(o){return o.current_step==='completed'&&['domestic_sea','domestic_sea_port','overseas_warehouse'].includes(o.shipping_mode)}
function needsDeliveryProof(o){return deliveryProofsReady&&proofApplies(o)&&!proofRecord(o)}
const TRACKING_NOTE_PREFIX='tracking:';
function trackingNumberFromNote(note){return String(note||'').startsWith(TRACKING_NOTE_PREFIX)?String(note).slice(TRACKING_NOTE_PREFIX.length).replace(/\s*\[rollback-count:\d+\]/g,'').trim():''}
function trackingNoteWithMetadata(number,note=''){const rollback=String(note||'').match(/\[rollback-count:\d+\]/)?.[0]||'';return TRACKING_NOTE_PREFIX+String(number||'').trim()+(rollback?' '+rollback:'')}
async function latestTrackingForStep(o,step){try{const rows=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&step_key=eq.'+step+'&completed_at=is.null&select=note,completed_at,started_at,created_at&order=started_at.desc,created_at.desc&limit=1');const row=rows[0];return {number:trackingNumberFromNote(row?.note),note:row?.note||''}}catch{return {number:trackingForStep(o,step),note:''}}}
function trackingEntries(o){const entries=eventsWithinCurrentFlow(o,eventsByOrderId.get(o.id)||[]).map(x=>({step:x.step_key,number:trackingNumberFromNote(x.note),at:x.completed_at||x.started_at})).filter(x=>x.number);if(o.tracking_no&&(flowFor(o).includes('tracking')||o.shipping_mode==='air_freight')&&!entries.some(x=>x.step==='tracking'))entries.push({step:'tracking',number:o.tracking_no,at:o.updated_at});return entries.sort((x,y)=>String(x.at).localeCompare(String(y.at)))}
function trackingForStep(o,step){return currentStageNumber(o,step,activeEventsByOrderId.get(o.id)||[])}
function trackingInline(o){return trackingEntries(o).map(x=>(STEP_LABELS[x.step]||x.step)+'：'+x.number).join(' · ')}
function stableStepKey(step){return step==='ocean_tracking'?'ocean_transit':step==='last_mile_tracking'?'last_mile':step}
function shipmentCurrentNumber(row,step){const flow=flowFor(row),current=flow.indexOf(stableStepKey(row.current_step)),target=flow.indexOf(step);if(current<target||target<0||['ocean_tracking','last_mile_tracking'].includes(row.current_step))return '';return String(row[step==='ocean_transit'?'ocean_tracking_no':'last_mile_tracking_no']||'').trim()}
function displayStepKey(o){if(['ocean_tracking','last_mile_tracking'].includes(o?.current_step))return o.current_step;const step=stableStepKey(o?.current_step),shipment=Object.prototype.hasOwnProperty.call(o||{},'ocean_tracking_no')||Object.prototype.hasOwnProperty.call(o||{},'last_mile_tracking_no');if(step==='ocean_transit'&&!(shipment?shipmentCurrentNumber(o,'ocean_transit'):trackingForStep(o,'ocean_transit')))return 'ocean_tracking';if(step==='last_mile'&&!(shipment?shipmentCurrentNumber(o,'last_mile'):trackingForStep(o,'last_mile')))return 'last_mile_tracking';return step}
function displayStepLabel(o){if(o?.current_step==='follower_create'&&!followerFactorySaved(o))return '待选择工厂';const key=displayStepKey(o);return STEP_LABELS[key]||key||'未知步骤'}
function factoryRowsForOrder(o){return factoriesByOrderId.get(o.id)||[]}
function factoryNamesForOrder(o){const rows=factoryRowsForOrder(o),assigned=o.products?.map(product=>product.factory_name).filter(Boolean)||[],names=rows.length?rows.map(x=>x.factory_name):assigned.length?assigned:String(o.factory_name||'').split('、');return [...new Set(names.map(x=>String(x||'').trim()).filter(Boolean))]}
function factoryDisplay(o){return factoryNamesForOrder(o).join('、')||'-'}
function factoryDelay(o){const rows=factoryRowsForOrder(o).filter(x=>x.started_at&&x.deadline_at&&!x.completed_at);let worst={level:'normal',days:0,name:''};for(const row of rows){const level=deadlineAlertLevel(o,row.deadline_at,'production'),days=overdueDaysFor(row.deadline_at);if((level==='red'?2:level==='yellow'?1:0)>(worst.level==='red'?2:worst.level==='yellow'?1:0))worst={level,days,name:row.factory_name}}return worst}
function shipmentRowsForOrder(o){return shipmentsByOrderId.get(o.id)||[]}
function shipmentDelay(o){const rows=shipmentRowsForOrder(o).filter(x=>!x.completed_at&&effectiveStepDeadline(x));let worst={level:'normal',days:0,name:''};for(const row of rows){const due=effectiveStepDeadline(row),level=stageAlertLevel(row),days=overdueDaysFor(due);if((level==='red'?2:level==='yellow'?1:0)>(worst.level==='red'?2:worst.level==='yellow'?1:0))worst={level,days,name:row.batch_name}}return worst}
function effectiveOrderAlertLevel(o){const levels=[o.current_step==='batch_shipping'?'normal':orderAlertLevel(o),factoryDelay(o).level,shipmentDelay(o).level],rank={normal:0,yellow:1,red:2};return levels.sort((a,b)=>rank[b]-rank[a])[0]}
function allFactoriesCompleted(o){const rows=factoryRowsForOrder(o);return !rows.length||rows.every(x=>x.completed_at)}
function orderSearchText(o){const shipping={domestic_express:'国内快递',air_freight:'国内空运',domestic_sea:'国内海运 海运',domestic_sea_port:'国内海运到港 到港',overseas_warehouse:'海外仓',express:'快递',truck:'卡派',europe:'非美国 欧洲',non_europe:'美国 非欧洲',stock:'库存',production:'生产'};return [...Object.values(o),displayStepLabel(o),STEP_LABELS[o.current_step]||'',shipping[o.shipping_mode]||'',shipping[o.overseas_method]||'',shipping[o.sea_region]||'',shipping[o.inventory_mode]||'',...factoryNamesForOrder(o),...shipmentRowsForOrder(o).flatMap(x=>Object.values(x)),...imageRowsForOrder(o).map(x=>x.file_name),...trackingEntries(o).map(x=>x.number)].filter(v=>v!=null).join(' ').toLowerCase()}
function bindCustomerInfoRule(form){const input=form?.elements?.customer_info,reminder=form?.querySelector('.customer-info-reminder');if(!input||!reminder)return()=>'';const update=()=>{const message=customerInfoReminder(input.value);reminder.hidden=!message;reminder.textContent=message;input.setAttribute('aria-invalid',message?'true':'false');return message};input.addEventListener('input',update);update();return update}
function bindProductNameRule(form){const input=form?.elements?.product_name,reminder=form?.querySelector('.product-name-reminder');if(!input||!reminder)return()=>'';const update=()=>{const message=productNameReminder(input.value);reminder.hidden=!message;reminder.textContent=message;input.setAttribute('aria-invalid',message?'true':'false');return message};input.addEventListener('input',update);update();return update}
function orderMoment(o){return String(o.order_date||'')+'|'+String(o.created_at||'')}
function findCustomerMatch(info,excludeId='',beforeOrder=null){const contact=extractCustomerContacts(info);if(!contact.emails.length&&!contact.phones.length)return null;const candidates=orders.filter(x=>!x.deleted_at&&x.id!==excludeId&&(!beforeOrder||orderMoment(x)<orderMoment(beforeOrder))).sort((a,b)=>orderMoment(b).localeCompare(orderMoment(a)));for(const previous of candidates){const old=extractCustomerContacts(previous.customer_info),email=contact.emails.some(x=>old.emails.includes(x)),phone=contact.phones.some(x=>old.phones.includes(x));if(email||phone)return {order:previous,reason:email&&phone?'邮箱和电话':email?'邮箱':'电话'}}return null}
function historicalCustomerMatch(o){return returningCustomerOrderIds.has(o.id)}
function returningCustomerHtml(o){return (monthlyReturningCustomerIds?monthlyReturningCustomerIds.has(o.id):historicalCustomerMatch(o))?'<span class="returning-customer">老客户</span>':''}
function bindCustomerCheck(form,excludeId=''){const input=form.elements.customer_info,box=form.querySelector('#customerMatch');if(!input||!box)return;const update=()=>{const match=findCustomerMatch(input.value,excludeId);box.hidden=!match;box.innerHTML=match?'检测到老客户：'+esc(match.reason)+'与历史订单 <b>'+esc(match.order.order_no)+'</b> 相同。':''};input.addEventListener('input',update);update()}
function destinationRiskFields(required=true){return `<label>目的国家 / 地区 ${required?'*':''}<input name="destination_country" list="destinationCountryList" placeholder="例如：美国、法国、日本" ${required?'required':''}></label><datalist id="destinationCountryList">${MAINSTREAM_DESTINATIONS.map(name=>`<option value="${esc(name)}">`).join('')}</datalist><section class="destination-risk-warning wide" hidden><strong>⚠ 非主流地址</strong><p>本地址属于非主流目的地，清关难度较大，请核查运输方式、运费、关税和清关要求。</p><label><input type="checkbox" name="destination_risk_acknowledged" value="true"> 我已核查以上信息，继续下单</label></section>`}
function pendingAddressSlot(order){
 if(!canFollowOrders()||order.deleted_at||!['business_placed','follower_create'].includes(order.current_step))return '';
 return '<span data-pending-address="'+esc(String(order.id))+'" hidden></span>';
}
async function showPendingAddresses(root,rows){
 const slots=root.querySelectorAll('[data-pending-address]');
 if(!slots.length)return;
 const byId=new Map(rows.map(o=>[String(o.id),o]));
 try{
  const {addressRisks}=await import('./remote-address.mjs');
  for(const slot of slots){
   const o=byId.get(slot.dataset.pendingAddress);
   if(!o||!slot.isConnected)continue;
   const risks=addressRisks(o.destination_country,o.customer_info,o.shipping_mode,o.overseas_method);
   for(const risk of risks){
    const note=document.createElement('span');
    note.dataset.addressRisk=risk.level;
    note.dataset.channel=risk.channel;
    note.textContent=risk.message;
    slot.append(note);
   }
   slot.hidden=!risks.length;
  }
 }catch(error){console.warn('偏远地址库加载失败',error)}
}
function bindDestinationRisk(form,existing=null){
 if(canFollowOrders()&&form.elements.customer_info){
  void import('./remote-address.mjs').then(({bindAddressRisk})=>bindAddressRisk(form)).catch(error=>console.warn('偏远地址库加载失败',error));
 }
 const input=form.elements.destination_country,panel=form.querySelector('.destination-risk-warning'),checkbox=form.elements.destination_risk_acknowledged;if(!input||!panel||!checkbox)return;const original=normalizeDestination(existing?.destination_country);const update=()=>{const result=classifyDestination(input.value),warn=result.risk==='non_mainstream';panel.hidden=!warn;checkbox.required=warn;if(!warn||normalizeDestination(input.value)!==original)checkbox.checked=false};if(existing?.destination_risk_acknowledged&&normalizeDestination(input.value)===original)checkbox.checked=true;input.addEventListener('input',update);input.addEventListener('change',update);update();if(existing?.destination_risk_acknowledged&&normalizeDestination(input.value)===original)checkbox.checked=true}
function applyDestinationRisk(form,payload,existing=null){const result=classifyDestination(payload.destination_country);payload.destination_country=result.canonical||result.input;if(!result.input){delete payload.destination_risk_acknowledged;return true}const checkbox=form.elements.destination_risk_acknowledged;if(result.risk==='non_mainstream'&&!checkbox.checked){form.querySelector('.error').textContent='该目的地属于非主流地址，请先核查运费、关税及清关信息并勾选确认。';form.querySelector('.destination-risk-warning')?.scrollIntoView({behavior:'smooth',block:'center'});return false}payload.destination_risk=result.risk;payload.destination_risk_acknowledged=result.risk==='non_mainstream';if(result.risk==='non_mainstream'){const same=existing?.destination_risk_acknowledged&&normalizeDestination(existing.destination_country)===normalizeDestination(result.input);payload.destination_risk_acknowledged_at=same?existing.destination_risk_acknowledged_at:new Date().toISOString();payload.destination_risk_acknowledged_by=same?existing.destination_risk_acknowledged_by:(session?.user?.email||profile?.email||'')}return true}
function alertLabel(level,value,prefix){const days=overdueDaysFor(value),text=level==='normal'?'正常':level==='yellow'?`超期 ${days} 天`:`严重超期 ${days} 天`;return `<span class="alert ${level}">${prefix}${text}</span>`}
function badge(o){if(needsDeliveryProof(o))return `<span class="alert blue">签收证明待补</span>`;const factory=factoryDelay(o),batch=shipmentDelay(o),stageDue=effectiveStepDeadline(o),stage=o.current_step==='batch_shipping'?'normal':stageAlertLevel(o),totalDue=overallDeadline(o),overall=o.current_step==='batch_shipping'?'normal':deadlineAlertLevel(o,totalDue),rank={normal:0,yellow:1,red:2},top=Math.max(rank[factory.level],rank[batch.level],rank[stage],rank[overall]);if(rank[batch.level]===top&&batch.level!=='normal')return `<span class="alert ${batch.level}">批次：${esc(batch.name)}${batch.level==='red'?'严重超期 ':'超期 '}${batch.days} 天</span>`;if(rank[factory.level]===top&&factory.level!=='normal')return `<span class="alert ${factory.level}">工厂：${esc(factory.name)}${factory.level==='red'?'严重超期 ':'超期 '}${factory.days} 天</span>`;if(stage==='normal'&&overall==='normal')return alertLabel('normal',stageDue,'');return `<span class="alert-pair">${alertLabel(stage,stageDue,'步骤：')}${alertLabel(overall,totalDue,'全程：')}</span>`}
function showOrderStatusAfterChange(status){
 statusFilter=status;
 alertFilter=partnerFilter=factoryFilter=businessFilter=redDelayCauseFilter=workflowStepFilter=dutyPrepaidFilter=forwarderPaidFilter='all';
 searchQuery=monthFilter='';
 currentPage=1;
}
function orderMatchesStatusTab(order,status){if(status==='trash')return true;if(status==='delivered')return order.current_step==='completed';if(status==='follower_create')return order.current_step==='follower_create'&&followerFactorySaved(order);if(status==='business_placed')return order.current_step==='business_placed';return !['completed','business_placed'].includes(order.current_step)}
function render(){appMutationObservers.splice(0).forEach(observer=>observer.disconnect());const follower=canFollowOrders(),supervisor=isSupervisor(),ella=isEllaAccount(profile?.email||session?.user?.email);if(statusFilter==='follower_create'&&!follower)statusFilter='active';const activeOrders=orders.filter(o=>!o.deleted_at),deletedOrders=orders.filter(o=>o.deleted_at),countBy=(namesForOrder)=>{const counts=new Map();activeOrders.forEach(o=>{[...new Set(namesForOrder(o).filter(Boolean))].forEach(name=>counts.set(name,(counts.get(name)||0)+1))});return (a,b)=>(counts.get(b)||0)-(counts.get(a)||0)||a.localeCompare(b,'zh-CN')},forwarders=[...new Set([...partners.filter(p=>p.kind==='forwarder').map(p=>p.name),...activeOrders.map(o=>o.forwarder_name).filter(Boolean)])].sort(countBy(o=>[o.forwarder_name])),factories=[...new Set([...partners.filter(p=>p.kind==='factory').map(p=>p.name),...activeOrders.flatMap(factoryNamesForOrder)])].sort(countBy(factoryNamesForOrder)),businesses=[...new Set(['Ella','Sherry','Demi','Rayna',...activeOrders.map(o=>o.business_name).filter(Boolean)])].sort(countBy(o=>[o.business_name])),source=statusFilter==='trash'&&follower?deletedOrders:activeOrders,filteredList=source.filter(o=>orderMatchesStatusTab(o,statusFilter)&&(alertFilter==='all'||(alertFilter==='proof'?needsDeliveryProof(o):effectiveOrderAlertLevel(o)===alertFilter))&&(partnerFilter==='all'||(partnerFilter==='none'?!o.forwarder_name:o.forwarder_name===partnerFilter))&&(factoryFilter==='all'||(factoryFilter==='none'?!factoryNamesForOrder(o).length:factoryNamesForOrder(o).includes(factoryFilter)))&&(businessFilter==='all'||(businessFilter==='none'?!o.business_name:o.business_name===businessFilter)&&true)&&(!searchQuery||orderSearchText(o).includes(searchQuery.trim().toLowerCase()))).sort((a,b)=>compareHomeOrders(a,b,orderSort,supervisor,ella)),totalPages=Math.max(1,Math.ceil(filteredList.length/(matchMedia("(max-width:700px)").matches?20:50))),page=Math.max(1,Math.min(currentPage,totalPages)),list=filteredList.slice((page-1)*(matchMedia("(max-width:700px)").matches?20:50),page*(matchMedia("(max-width:700px)").matches?20:50)),counts={yellow:0,red:0,proof:deliveryProofsReady?activeOrders.filter(needsDeliveryProof).length:null};currentPage=page;activeOrders.filter(o=>orderMatchesStatusTab(o,'active')).forEach(o=>{const l=effectiveOrderAlertLevel(o);if(counts[l]!=null)counts[l]++});
 $("#app").innerHTML=`<header><a class="brand brand-home" href="/" aria-label="返回首页"><img src="/brand-logo.png" alt="Cargo Pulse"><span>Cargo Pulse</span></a>${session && profile ? `<div class="resource-links"><a href="https://www.kdocs.cn/l/cdAUIYgMbjm1" target="_blank" rel="noopener">库存</a><a href="https://www.kdocs.cn/l/ceGbwUdBiumR" target="_blank" rel="noopener">物流参数</a><button id="imageResource">图片下载</button>${weeklyReportNavVisible({profile,supervisor,cached:cachedWeeklyNav()})?`<button type="button" id="weeklyReport">周报</button>`:""}${supervisor?'<button type="button" id="profitAnalysis">利润分析</button>':''}</div>` : ""}<nav>${session?`${notificationBellHtml()}<span>${esc(session.user.email)}</span><strong>${supervisor?'主管':follower?'跟单':'业务员'}</strong><button id="logout">退出</button>`:`<button id="login">登录</button>`}</nav></header><main>
 ${session?`<section class="stats"><article class="${alertFilter==='all'&&statusFilter==='active'?'selected':''}" data-alert="all"><small>全部进行中</small><b>${activeOrders.filter(o=>orderMatchesStatusTab(o,'active')).length}</b><span>查看所有订单</span></article><article class="yellow ${alertFilter==='yellow'?'selected':''}" data-alert="yellow"><small>黄色提醒</small><b>${counts.yellow}</b><span>超期 1–2 天或 1–7 天</span></article><article class="red ${alertFilter==='red'?'selected':''}" data-alert="red" title="效果图超期当天直接标红，国内快递生产、签收及海外仓发货、签收超期第 3 天起标红，其他环节第 8 天起标红"><small>红色异常</small><b>${counts.red}</b><span>效果图超期即标红</span></article><article class="blue proof-stat ${alertFilter==='proof'?'selected':''}" data-alert="proof"><small>签收证明待补</small><b>${counts.proof??'…'}</b><span>已送达，等待上传证明</span></article></section>
 <section class="order-panel"><div class="order-controls"><div><p class="kicker">ORDER CENTER</p><h2>订单中心</h2><small>${supervisor?'待选择工厂优先，其余':ella?'待业务员认领下单优先，其余':''}按下单日期排序，${orderSort==='desc'?'最新订单在最上方':'最早订单在最上方'}</small></div><div class="order-control-actions"><form class="searchbar searchbox" id="orderSearchForm"><span class="search-icon">⌕</span><input id="orderSearch" value="${esc(searchQuery)}" placeholder="搜索订单号、客户名称、电话或邮箱" autocomplete="off"><button type="button" class="search-clear" id="clearOrderSearch" aria-label="清除搜索" hidden>×</button><button type="submit" class="search-submit">搜索</button></form>${follower?`<button class="primary compact-new-order" id="newOrder">＋ 创建订单</button><button type="button" class="compact-new-order factory-export-button" id="selectFactoryOrdersPage">全选本页</button><button type="button" class="compact-new-order factory-export-button" id="exportFactoryOrders" ${factoryExportProgress?'disabled':''} title="勾选已创建的订单，导出给工厂。交货日期留空，由跟单填写">${factoryExportProgress||'导出工厂下单文件'+(factoryExportCount()?`（${factoryExportCount()}）`:'')}</button>`:""}${profile?.role==='business'?`<button class="primary compact-new-order" id="newSalesOrder">＋ 新建下单</button><button type="button" class="compact-new-order" id="salespersonDrafts">我的草稿</button>`:""}</div></div><div class="index-filters"><label>按业务员<select id="businessFilter"><option value="all">全部业务员</option>${businesses.map(x=>`<option value="${esc(x)}" ${businessFilter===x?'selected':''}>${esc(x)}</option>`).join('')}<option value="none" ${businessFilter==='none'?'selected':''}>未分配业务员</option></select></label><label>按物流商<select id="partnerFilter"><option value="all">全部物流商</option>${forwarders.map(x=>`<option value="${esc(x)}" ${partnerFilter===x?'selected':''}>${esc(x)}</option>`).join('')}<option value="none" ${partnerFilter==='none'?'selected':''}>未选择物流商</option></select></label><label>按工厂<select id="factoryFilter"><option value="all">全部工厂</option>${factories.map(x=>`<option value="${esc(x)}" ${factoryFilter===x?'selected':''}>${esc(x)}</option>`).join('')}<option value="none" ${factoryFilter==='none'?'selected':''}>未选择工厂</option></select></label></div><div class="toolbar"><div class="status-tabs"><button class="${statusFilter==='active'?'active':''}" data-status="active">进行中 <span>${activeOrders.filter(o=>orderMatchesStatusTab(o,'active')).length}</span></button><button class="${statusFilter==='business_placed'?'active':''}" data-status="business_placed">待下单给工厂 <span>${activeOrders.filter(o=>orderMatchesStatusTab(o,'business_placed')).length}</span></button><button class="${statusFilter==='delivered'?'active':''}" data-status="delivered">已送达 <span>${activeOrders.filter(o=>o.current_step==='completed').length}</span></button>${follower?`<button class="${statusFilter==='trash'?'active':''}" data-status="trash">回收站 <span>${deletedOrders.length}</span></button><button class="${statusFilter==='follower_create'?'active':''}" data-status="follower_create">待跟单创建订单 <span>${activeOrders.filter(o=>orderMatchesStatusTab(o,'follower_create')).length}</span></button>`:""}</div><div class="order-results"><div class="result-count">${statusFilter==='trash'?'已删除订单':statusFilter==='follower_create'?'待跟单创建订单':statusFilter==='business_placed'?'待下单给工厂':alertFilter==='all'?'全部订单':alertFilter==='yellow'?'黄色提醒':alertFilter==='proof'?'签收证明待补':'红色异常'} · ${filteredList.length} 个结果</div><button id="orderSortToggle" class="sort-toggle" type="button" title="${orderSort==='desc'?'当前：最新在前，点击改为最早在前':'当前：最早在前，点击改为最新在前'}" aria-label="切换下单日期排序"><b aria-hidden="true">⇅</b></button></div><div class="tool-actions">${supervisor?`<button id="users">用户管理</button>`:""}${(supervisor||follower)?`<button id="partners">工厂 / 货代</button>`:""}</div></div>
 <section class="orders">${list.length?list.map(o=>`<article class="order-card ${!supervisor&&(follower||profile?.role==='business')?'order-card-money-layout ':''}${o.deleted_at?'deleted':needsDeliveryProof(o)?'proof-blue':effectiveOrderAlertLevel(o)}" data-order="${o.id}"><div class="card-top">${canFollowOrders()&&isFactoryExportable(o)?`<span class="order-no-wrap"><label class="factory-export-check"><input type="checkbox" data-factory-export="${esc(String(o.id))}" ${factoryExportSelection.has(String(o.id))?'checked':''} aria-label="选择订单 ${esc(o.order_no||'')}"></label><span class="order-no">${esc(o.order_no)}</span></span>`:`<span class="order-no">${esc(o.order_no)}</span>`}${follower&&o.factory_order_no?`<small class="factory-order-number">工厂单号 ${esc(o.factory_order_no)}</small>`:''}</div><div class="card-main"><div class="product-summary"><div class="product-copy"><h3>${esc(o.product_name)} <small>× ${orderQuantityLabel(o)}</small></h3><p>${esc(o.customer_info)}</p>${pendingAddressSlot(o)}${returningCustomerHtml(o)}${trackingInline(o)?`<p class="tracking-preview">单号 · ${esc(trackingInline(o))}</p>`:''}</div></div><strong class="step-name">${esc(displayStepLabel(o))}</strong></div><footer><span><small>下单日期</small>${o.order_date?new Date(o.order_date).toLocaleDateString('zh-CN'):'—'}</span><span><small>${o.deleted_at?'删除时间':'阶段截止'}</small>${o.deleted_at?new Date(o.deleted_at).toLocaleString('zh-CN'):(o.step_deadline?new Date(o.step_deadline).toLocaleDateString('zh-CN'):'等待设置')}</span><span><small>${o.deleted_at?(o.shopify_fully_refunded_at?'删除原因':'删除账号'):'负责业务员'}</small>${o.deleted_at?esc(o.shopify_fully_refunded_at?'Shopify 全额退款':o.deleted_by_email||'历史记录（未记录）'):esc(o.business_name||'未分配')}</span><span class="forwarder-column"><small>发货货代</small>${esc(o.forwarder_name||'未选择')}</span>${salespersonCardActions(o)}</footer><div class="card-status">${o.deleted_at?'<span class="recycle-badge">已删除</span>':badge(o)}${orderHasUnreadNotification(o)?'<i class="order-notify-dot" aria-label="未读通知"></i>':''}</div>${orderListAmountRow(o)}</article>`).join(""):`<div class="empty"><b>没有找到订单</b><span>请尝试更换搜索词或索引条件</span></div>`}</section>${filteredList.length?`<div class="pagination"><button data-page="${page-1}" ${page<=1?'disabled':''}>← 上一页</button><span>第 ${page} / ${totalPages} 页 · 共 ${filteredList.length} 个订单</span><button data-page="${page+1}" ${page>=totalPages?'disabled':''}>下一页 →</button></div>`:''}</section>`:`<section class="signin"><h2>登录后查看订单</h2><p>请使用公司账号登录 Cargo Pulse。</p><button class="primary" id="login2">登录</button></section>`}</main>
 <dialog id="auth"><form id="authForm"><button class="x" type="button">×</button><h2>${registration&&inviteToken?'注册':'登录'} Cargo Pulse</h2><label>邮箱<input name="email" type="email" required></label><label>密码（任意 6 位数字或文字）<input name="password" type="password" minlength="6" placeholder="例如：123456" required></label><p class="error"></p><div class="actions">${registration&&inviteToken?'<button name="mode" value="signup">注册</button>':''}<button class="primary" name="mode" value="login">登录</button></div></form></dialog>
 <dialog id="orderDialog"></dialog><dialog id="detail"></dialog><dialog id="manage"></dialog><dialog id="resourceDialog"></dialog>`;renderImpersonationBanner();renderCurrentTotalElapsed();renderMissingEmailAlerts();void showPendingAddresses(document,list);renderRedDelayCauseControls();bind();bindOrderListAmounts();bindNotifications();void refreshNotificationsIfStale();renderOrderLoadState();bindProductWeightObservers();bindForwarderPaymentObservers();bindDutyPrepaymentObservers();bindInternalResourceLinks();const routeParams=new URLSearchParams(location.search),resourceRoute=routeParams.get('resource');if(resourceRoute&&!INTERNAL_RESOURCES[resourceRoute]){history.replaceState({},'',location.pathname)}else if(session&&ordersReady&&INTERNAL_RESOURCES[resourceRoute])setTimeout(()=>{const page=$('#app main');if(session&&new URLSearchParams(location.search).get('resource')===resourceRoute&&!page?.classList.contains('internal-resource-page-shell'))openInternalResource(resourceRoute,false)},0);if(session&&ordersReady&&routeParams.get('weekly-report')==='1')setTimeout(()=>{const page=$('#app main');if(session&&new URLSearchParams(location.search).get('weekly-report')==='1'&&!page?.classList.contains('weekly-report-page'))openWeeklyReport(false)},0);
 if(session&&ordersReady&&routeParams.get('profit-analysis')==='1')void openProfitAnalysis(false);
}
function renderImpersonationBanner(){const original=storedSupervisorSession();if(!session||!original)return;const banner=document.createElement('div');banner.className='impersonation-banner';banner.innerHTML='<span>主管模拟登录：当前正在查看 <b>'+esc(session.user?.email||'其他账号')+'</b></span><button type="button">返回主管账号</button>';banner.querySelector('button').onclick=async event=>{const button=event.currentTarget;button.disabled=true;button.textContent='正在返回…';try{await returnToSupervisor()}catch(error){button.disabled=false;button.textContent='返回主管账号';alert(error.message)}};document.querySelector('header')?.insertAdjacentElement('afterend',banner)}
function renderDeliveryProofLoadState(){if(!session)return;const card=document.querySelector('[data-alert="proof"]');if(!card)return;card.inert=!deliveryProofsReady;card.setAttribute('aria-busy',String(!deliveryProofsReady&&!deliveryProofsError));if(deliveryProofsReady)return;const label=deliveryProofsError?'加载失败，请刷新重试':'正在加载签收证明';card.querySelector('b').textContent='…';card.querySelector('span').textContent=label;if(alertFilter==='proof'){const results=document.querySelector('.result-count'),list=document.querySelector('.orders');if(results)results.textContent=label;if(list)list.textContent=label}}
function renderOrderLoadState(){mountIssueHome({api,userId:session?.user?.id,backend:cfg.backend,openOrder:openIssueOrder,loadOrderContext:loadAfterSalesOrderContext,renderHome:()=>{render();resumePendingLiveSync()}});renderDeliveryProofLoadState();if(!session||ordersReady||orders.length)return;document.querySelectorAll('.stats b,.status-tabs span').forEach(node=>node.textContent='…');const results=document.querySelector('.result-count'),list=document.querySelector('.orders');if(results)results.textContent=ordersLoadError?'订单读取失败':'正在读取订单…';if(list)list.innerHTML=ordersLoadError?`<div class="order-load-state error"><b>订单加载失败</b><span>${esc(ordersLoadError)}</span><button id="retryOrders" type="button">重新加载</button></div>`:'<div class="order-load-state"><b>正在读取订单数据…</b><span>手机网络较慢时请稍候，实际数据不会显示为 0。</span></div>';document.querySelectorAll('.stats article,.status-tabs button,.index-filters select,.order-controls input,.order-controls button').forEach(control=>{control.disabled=true});document.querySelector('#retryOrders')?.addEventListener('click',()=>{ordersLoadError='';render();refresh().catch(()=>{})})}
function currentTotalElapsed(o){const parts=String(o.order_date||'').slice(0,10).split('-').map(Number),now=new Date();if(parts.length!==3||parts.some(Number.isNaN))return '—';const startDay=Date.UTC(parts[0],parts[1]-1,parts[2]),today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());return Math.max(0,Math.round((today-startDay)/86400000))+' 天'}
function renderCurrentTotalElapsed(){document.querySelectorAll('.orders .order-card').forEach(card=>{const o=orders.find(item=>String(item.id)===card.dataset.order),field=card.querySelector('footer span:nth-child(2)');if(!o||!field)return;const label=document.createElement('small');label.textContent='现总耗时';field.replaceChildren(label,document.createTextNode(currentTotalElapsed(o)))})}
function renderMissingEmailAlerts(){document.querySelectorAll('.orders .order-card').forEach(card=>{const o=orders.find(item=>String(item.id)===card.dataset.order);if(!o||o.deleted_at||extractCustomerContacts(o.customer_info).emails.length)return;const status=card.querySelector('.card-status');if(!status)return;status.querySelector(':scope > .alert.normal')?.remove();const warning=document.createElement('span');warning.className='alert red missing-email-alert';warning.textContent='客户邮箱未填写';status.append(warning)})}
const RED_DELAY_CAUSES={factory:'工厂问题',forwarder:'货代问题',customer:'客户问题'};
const WORKFLOW_FILTER_STEPS=['sales_supplement','awaiting_factory','follower_create'];
let monthFilter='',redDelayCauseFilter='all',workflowStepFilter='all',dutyPrepaidFilter='all',forwarderPaidFilter='all',redDelayCauseReady=false,productWeightReady=false,forwarderPaymentReady=false,dutyPrepaymentReady=false,monthlyReturningCustomerIds=null;
function renderRedDelayCauseControls(){if(!redDelayCauseReady)return;document.querySelectorAll('.orders .order-card').forEach(card=>{const o=orders.find(item=>String(item.id)===card.dataset.order);if(!o||o.deleted_at||effectiveOrderAlertLevel(o)!=='red')return;const status=card.querySelector('.card-status');if(!status)return;if(canFollowOrders()){const select=document.createElement('select');select.className='red-delay-cause-select'+(o.red_delay_cause?'':' required');select.setAttribute('aria-label','选择红色超时原因');select.innerHTML='<option value="">选择超时原因</option>'+Object.entries(RED_DELAY_CAUSES).map(([value,label])=>`<option value="${value}" ${o.red_delay_cause===value?'selected':''}>${label}</option>`).join('');select.onclick=e=>e.stopPropagation();select.onchange=async e=>{e.stopPropagation();const value=e.target.value;if(!value){e.target.value=o.red_delay_cause||'';return}e.target.disabled=true;try{if(value==='forwarder')await rememberForwarderIssue(o.id);await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify({red_delay_cause:value,updated_at:new Date().toISOString()})});o.red_delay_cause=value;render()}catch(error){e.target.disabled=false;e.target.value=o.red_delay_cause||'';alert('超时原因保存失败：'+error.message)}};status.append(select)}else{const tag=document.createElement('span');tag.className='alert red red-delay-cause-label';tag.textContent=o.red_delay_cause?RED_DELAY_CAUSES[o.red_delay_cause]:'超时原因待跟单选择';status.append(tag)}})}
const renderWithoutMonthFilter=render;
render=function(){if(session&&(profile?.role||session.user?.role)==='finance'){renderFinanceHome();return}const allOrders=orders,months=[...new Set(allOrders.filter(o=>!o.deleted_at).map(o=>String(o.order_date||'').slice(0,7)).filter(x=>/^\d{4}-\d{2}$/.test(x)))].sort().reverse(),scoped=monthFilter||redDelayCauseFilter!=='all'||workflowStepFilter!=='all'||dutyPrepaidFilter!=='all'||forwarderPaidFilter!=='all';redDelayCauseReady=allOrders.some(o=>Object.prototype.hasOwnProperty.call(o,'red_delay_cause'));productWeightReady=allOrders.some(o=>Object.prototype.hasOwnProperty.call(o,'product_weight_kg'));forwarderPaymentReady=allOrders.some(o=>Object.prototype.hasOwnProperty.call(o,'forwarder_paid'));dutyPrepaymentReady=allOrders.some(o=>Object.prototype.hasOwnProperty.call(o,'duty_prepaid'));if(scoped){monthlyReturningCustomerIds=new Set(allOrders.filter(o=>historicalCustomerMatch(o)).map(o=>o.id));orders=allOrders.filter(o=>(!monthFilter||String(o.order_date||'').startsWith(monthFilter))&&(redDelayCauseFilter==='all'||effectiveOrderAlertLevel(o)==='red'&&o.red_delay_cause===redDelayCauseFilter)&&workflowStepMatches(o,workflowStepFilter)&&(dutyPrepaidFilter==='all'||o.duty_prepaid===(dutyPrepaidFilter==='yes'))&&(forwarderPaidFilter==='all'||o.current_step==='completed'&&o.forwarder_paid===(forwarderPaidFilter==='paid')))}try{renderWithoutMonthFilter()}finally{orders=allOrders;monthlyReturningCustomerIds=null}renderMonthFilter(months);renderRedDelayCauseFilter(allOrders);renderWorkflowStepFilter(allOrders);renderFinancialFilters();renderForwarderAnalysisNav();renderCustomerDirectoryNav()}
function renderMonthFilter(months){if(!session)return;const main=document.querySelector('main'),stats=main?.querySelector('.stats'),anchor=stats||main?.querySelector('.order-panel');if(!main||!anchor)return;const bar=document.createElement('section');bar.className='month-filter-bar';bar.innerHTML=`<div><b>按月份查看</b><span>${monthFilter?'当前仅显示 '+esc(monthFilter.replace('-', ' 年 '))+' 月的订单与提醒':'当前显示全部订单的提醒汇总'}</span></div><select id="monthFilter"><option value="">全部月份</option>${months.map(month=>`<option value="${month}" ${monthFilter===month?'selected':''}>${month.replace('-', ' 年 ')} 月</option>`).join('')}</select>`;main.insertBefore(bar,anchor);bar.querySelector('select').onchange=e=>{monthFilter=e.target.value;redDelayCauseFilter='all';alertFilter='all';statusFilter=workflowStepFilter==='completed'?'delivered':'active';currentPage=1;render()}}
function renderRedDelayCauseFilter(allOrders){if(!redDelayCauseReady||!session)return;const filters=document.querySelector('.index-filters');if(!filters)return;const monthOrders=allOrders.filter(o=>!o.deleted_at&&(!monthFilter||String(o.order_date||'').startsWith(monthFilter))),counts=Object.fromEntries(Object.keys(RED_DELAY_CAUSES).map(key=>[key,monthOrders.filter(o=>effectiveOrderAlertLevel(o)==='red'&&o.red_delay_cause===key).length]));const label=document.createElement('label');label.className='red-delay-cause-filter';label.innerHTML=`按超时原因<select id="redDelayCauseFilter"><option value="all">全部红色原因</option>${Object.entries(RED_DELAY_CAUSES).map(([value,text])=>`<option value="${value}" ${redDelayCauseFilter===value?'selected':''}>${text} (${counts[value]})</option>`).join('')}</select>`;filters.append(label);label.querySelector('select').onchange=e=>{redDelayCauseFilter=e.target.value;if(redDelayCauseFilter!=='all'){if(workflowStepFilter==='completed')workflowStepFilter='all';forwarderPaidFilter='all'}alertFilter=redDelayCauseFilter==='all'?alertFilter:'red';statusFilter=workflowStepFilter==='completed'?'delivered':'active';currentPage=1;render()};document.querySelectorAll('[data-alert],[data-status]').forEach(button=>button.addEventListener('click',()=>{if(button.dataset.alert!=='red')redDelayCauseFilter='all'},{capture:true}))}
function normalizedWorkflowStep(value){if(value==='ready_to_ship')return 'shipping_selection';return stableStepKey(value)}
function workflowFilterLabel(step){if(step==='awaiting_factory')return displayStepLabel({current_step:'follower_create',factory_name:''});if(step==='follower_create'||step==='sales_supplement')return displayStepLabel({current_step:step,factory_name:'Factory'});return STEP_LABELS[step]||step}
function workflowStepMatches(o,step){if(step==='all')return true;if(step==='awaiting_factory')return o?.current_step==='follower_create'&&!followerFactorySaved(o);if(step==='follower_create')return o?.current_step==='follower_create'&&followerFactorySaved(o);if(step==='sales_supplement')return o?.current_step==='sales_supplement';const current=normalizedWorkflowStep(o.current_step);if(step==='completed'||step==='batch_shipping')return current===step;if(step==='shipping_selection'&&current==='shipping_selection')return true;if(step==='production_shipping'&&(o?.current_step==='production_shipping'||displayStepKey(o)==='production_shipping'||displayStepLabel(o)==='完成生产并发货'))return true;if(displayStepKey(o)===step)return true;if(current!=='batch_shipping')return false;return shipmentRowsForOrder(o).some(row=>!row.completed_at&&(displayStepKey(row)===step||(step==='shipping_selection'&&normalizedWorkflowStep(row.current_step)==='shipping_selection')))}
function renderWorkflowStepFilter(allOrders){if(!session)return;const filters=document.querySelector('.index-filters');if(!filters)return;const candidates=allOrders.filter(o=>!o.deleted_at&&(!monthFilter||String(o.order_date||'').startsWith(monthFilter))&&(redDelayCauseFilter==='all'||effectiveOrderAlertLevel(o)==='red'&&o.red_delay_cause===redDelayCauseFilter)),counts=Object.fromEntries(WORKFLOW_FILTER_STEPS.map(step=>[step,candidates.filter(o=>workflowStepMatches(o,step)).length])),label=document.createElement('label');label.className='workflow-step-filter';label.innerHTML=`按当前流程<select id="workflowStepFilter"><option value="all">全部流程</option>${WORKFLOW_FILTER_STEPS.map(step=>`<option value="${step}" ${workflowStepFilter===step?'selected':''}>${workflowFilterLabel(step)} (${counts[step]})</option>`).join('')}</select>`;filters.append(label);label.querySelector('select').onchange=e=>{workflowStepFilter=e.target.value;if(workflowStepFilter==='completed')redDelayCauseFilter='all';else forwarderPaidFilter='all';alertFilter='all';statusFilter=workflowStepFilter==='completed'?'delivered':'active';currentPage=1;render()};document.querySelectorAll('[data-status]').forEach(button=>button.addEventListener('click',()=>{workflowStepFilter='all'},{capture:true}))}
function renderFinancialFilters(){if(!session)return;const filters=document.querySelector('.index-filters');if(!filters)return;if(dutyPrepaymentReady){const duty=document.createElement('label');duty.className='duty-prepaid-filter';duty.innerHTML=`按关税预付<select id="dutyPrepaidFilter"><option value="all">全部</option><option value="yes" ${dutyPrepaidFilter==='yes'?'selected':''}>是</option><option value="no" ${dutyPrepaidFilter==='no'?'selected':''}>否</option></select>`;filters.append(duty);duty.querySelector('select').onchange=e=>{dutyPrepaidFilter=e.target.value;currentPage=1;render()}}if(forwarderPaymentReady){const payment=document.createElement('label');payment.className='forwarder-paid-filter';payment.innerHTML=`按物流商付款<select id="forwarderPaidFilter"><option value="all">全部</option><option value="paid" ${forwarderPaidFilter==='paid'?'selected':''}>已付款</option><option value="unpaid" ${forwarderPaidFilter==='unpaid'?'selected':''}>未付款</option></select>`;filters.append(payment);payment.querySelector('select').onchange=e=>{forwarderPaidFilter=e.target.value;if(forwarderPaidFilter!=='all'){workflowStepFilter='completed';redDelayCauseFilter='all';alertFilter='all';statusFilter='delivered'}currentPage=1;render()};document.querySelectorAll('[data-alert],[data-status]').forEach(button=>button.addEventListener('click',()=>{forwarderPaidFilter='all'},{capture:true}))}}
function detailOrder(){const orderNo=$('#detail .detail-title .kicker')?.textContent?.trim();return orders.find(o=>String(o.order_no).trim()===orderNo)}
function bindProductWeightObservers(){if(!productWeightReady)return;const orderDialog=$('#orderDialog'),detailDialog=$('#detail');if(orderDialog)observeAppMutations(orderDialog,()=>{const form=orderDialog.querySelector('#shippingForm,#batchShippingForm');if(!form||form.dataset.weightBound)return;const o=detailOrder();if(!o)return;form.dataset.weightBound='true';const label=document.createElement('label');label.className='product-weight-field';label.innerHTML=`产品重量（kg，选填）<input name="product_weight_kg" type="number" min="0.01" step="0.01" value="${o.product_weight_kg??''}" placeholder="可留空，例如：125.5">`;const rows=form.querySelector('#batchRows'),grid=form.querySelector('.grid');if(rows)rows.before(label);else grid?.prepend(label);const original=form.onsubmit;form.addEventListener('submit',async e=>{if(e.weightHandled)return;e.preventDefault();e.stopImmediatePropagation();const input=form.elements.product_weight_kg,raw=input.value.trim(),weight=raw===''?null:Number(raw);if(raw!==''&&(!input.reportValidity()||!Number.isFinite(weight)||weight<=0))return;const button=e.submitter;if(button)button.disabled=true;try{await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify({product_weight_kg:weight,updated_at:new Date().toISOString()})});o.product_weight_kg=weight;e.weightHandled=true;await original.call(form,e)}catch(error){form.querySelector('.error').textContent='产品重量保存失败：'+error.message;if(button)button.disabled=false}},{capture:true})});if(detailDialog)observeAppMutations(detailDialog,()=>{const o=detailOrder(),list=detailDialog.querySelector('.detail dl');if(!o||!list||list.querySelector('.product-weight-detail')||o.product_weight_kg==null)return;const row=document.createElement('div');row.className='product-weight-detail';row.innerHTML=`<dt>产品重量</dt><dd>${esc(o.product_weight_kg)} kg</dd>`;list.append(row)} )}
function completionPaymentChoice(){const selected=document.querySelector('#stageDateForm [name="forwarder_paid"]:checked,#shipmentActionForm [name="forwarder_paid"]:checked');return selected?selected.value==='true':null}
function paymentChoiceHtml(value=true){return `<fieldset class="forwarder-payment-choice"><legend>是否已付款给物流商？*</legend><label><input type="radio" name="forwarder_paid" value="true" ${value!==false?'checked':''} required> 已付款</label><label><input type="radio" name="forwarder_paid" value="false" ${value===false?'checked':''} required> 未付款</label></fieldset>`}
function bindForwarderPaymentObservers(){if(!forwarderPaymentReady)return;const orderDialog=$('#orderDialog'),detailDialog=$('#detail');if(orderDialog)observeAppMutations(orderDialog,()=>{const form=orderDialog.querySelector('#stageDateForm,#shipmentActionForm');if(!form||form.querySelector('.forwarder-payment-choice'))return;const o=detailOrder();if(!o||!Object.prototype.hasOwnProperty.call(o,'forwarder_paid'))return;let finishesOrder=false;if(form.id==='stageDateForm'){const needsNumber=['ocean_transit','last_mile'].includes(o.current_step)&&!trackingForStep(o,o.current_step);finishesOrder=!needsNumber&&nextStep(o,o.current_step).key==='completed'}else{const batchName=form.querySelector('.kicker')?.textContent?.replace(/^BATCH\s*·\s*/,'').trim(),row=shipmentRowsForOrder(o).find(x=>x.batch_name===batchName),active=shipmentRowsForOrder(o).filter(x=>!x.completed_at);finishesOrder=!!row&&nextStep(row,row.current_step).key==='completed'&&active.length===1}if(!finishesOrder)return;const field=document.createElement('div');field.innerHTML=paymentChoiceHtml(o.forwarder_paid);form.querySelector('.error')?.before(field.firstElementChild)});if(detailDialog)observeAppMutations(detailDialog,()=>{const o=detailOrder(),list=detailDialog.querySelector('.detail dl');if(!o||o.current_step!=='completed'||!Object.prototype.hasOwnProperty.call(o,'forwarder_paid')||!list||list.querySelector('.forwarder-payment-detail'))return;const row=document.createElement('div');row.className='forwarder-payment-detail';row.innerHTML=`<dt>物流商付款</dt><dd>${canFollowOrders()?`<select aria-label="物流商付款状态"><option value="true" ${o.forwarder_paid!==false?'selected':''}>已付款</option><option value="false" ${o.forwarder_paid===false?'selected':''}>未付款</option></select>`:`<strong class="${o.forwarder_paid===false?'unpaid':''}">${o.forwarder_paid===false?'未付款':'已付款'}</strong>`}</dd>`;list.append(row);row.querySelector('select')?.addEventListener('change',async event=>{const select=event.currentTarget,paid=select.value==='true';select.disabled=true;try{await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify({forwarder_paid:paid,updated_at:new Date().toISOString()})});o.forwarder_paid=paid} catch(error){select.value=String(o.forwarder_paid!==false);alert('付款状态保存失败：'+error.message)}finally{select.disabled=false}})} )}
function bindDutyPrepaymentObservers(){if(!dutyPrepaymentReady)return;const orderDialog=$('#orderDialog'),detailDialog=$('#detail');if(orderDialog)observeAppMutations(orderDialog,()=>{const form=orderDialog.querySelector('#orderForm');if(!form||form.querySelector('[name="duty_prepaid"]'))return;const editing=form.querySelector('h2')?.textContent?.includes('编辑'),o=editing?detailOrder():null,anchor=form.querySelector('[name="requirements"]')?.closest('label');if(!anchor)return;const selectLabel=document.createElement('label');selectLabel.className='duty-prepaid-field';selectLabel.innerHTML=`关税预付 *<select name="duty_prepaid" required><option value="false" ${o?.duty_prepaid===true?'':'selected'}>否</option><option value="true" ${o?.duty_prepaid===true?'selected':''}>是</option></select>`;const noteLabel=document.createElement('label');noteLabel.className='wide duty-prepaid-note-field';noteLabel.innerHTML=`关税预付备注<textarea name="duty_prepaid_note" maxlength="2000" placeholder="填写预付金额、付款时间或其他关税说明">${esc(o?.duty_prepaid_note||'')}</textarea>`;anchor.before(selectLabel,noteLabel)});if(detailDialog)observeAppMutations(detailDialog,()=>{const o=detailOrder(),list=detailDialog.querySelector('.detail dl');if(!o||!Object.prototype.hasOwnProperty.call(o,'duty_prepaid')||!list||list.querySelector('.duty-prepaid-detail'))return;const status=document.createElement('div');status.className='duty-prepaid-detail';status.innerHTML=`<dt>关税预付</dt><dd><strong class="${o.duty_prepaid?'prepaid':'not-prepaid'}">${o.duty_prepaid?'是':'否'}</strong></dd>`;const note=document.createElement('div');note.className='duty-prepaid-note-detail';note.innerHTML=`<dt>关税预付备注</dt><dd>${esc(o.duty_prepaid_note||'-')}</dd>`;list.append(status,note)} )}
function orderForm(extraEnabled=true,customerRule=false){const businesses=profiles.filter(p=>p.role==='business'),fac=partners.filter(p=>p.kind==='factory'),fw=partners.filter(p=>p.kind==='forwarder');return `<form id="orderForm"><button class="x" type="button">×</button><h2>创建订单</h2><div class="grid"><label>后台订单号 *<input name="order_no" required></label><label>下单日期 *<input name="order_date" type="date" value="${new Date().toISOString().slice(0,10)}" required></label><label>产品名称 *<input name="product_name" required></label><label>尺寸 *<input name="size" required></label><label>数量 *<input name="quantity" type="number" min="1" required></label><label class="wide">客户信息（姓名、地址、联系方式）*<textarea name="customer_info" required></textarea>${customerRule?'<small class="customer-info-hint">必须包含地址、邮箱和电话</small><span class="customer-info-reminder" hidden></span>':''}<span id="customerMatch" class="customer-match" hidden></span></label>${destinationRiskFields(extraEnabled)}<label>风机／气泵 *<select name="blower" required><option value="">请选择</option><option>包风机</option><option>包气泵</option><option>不包风机</option><option>不包气泵</option></select></label><label>负责业务员 *<select name="business_name" required><option value="" disabled selected>请选择</option><option>Ella</option><option>Sherry</option><option>Demi</option><option>Rayna</option></select></label><label>库存 / 生产<select name="inventory_mode"><option value="production">下单生产</option><option value="stock">现有库存</option></select></label><label>主工厂<input name="factory_name" list="factoryList" maxlength="120" placeholder="选择已有工厂或手动输入"></label>${factoryFeatureReady&&extraEnabled?`<fieldset class="extra-factories wide"><legend>其他工厂（可选）</legend><p>一个订单由多家工厂生产时勾选；每家工厂分别计时和判断责任。</p><div>${fac.map(x=>`<label><input type="checkbox" name="extra_factory" value="${esc(x.name)}"><span>${esc(x.name)}</span></label>`).join('')}<label><input type="checkbox" data-extra-factory-toggle><span>${MANUAL_FACTORY_LABEL}</span></label></div><label class="factory-manual-field" hidden>其他工厂名称<input name="extra_factory" maxlength="120" pattern=".*\\S.*" disabled></label></fieldset>`:``}<label>效果图<select name="needs_rendering"><option value="false">不画效果图</option><option value="true">画效果图</option></select></label>${shipmentFeatureReady?`<label>是否分批发货<select name="split_shipping"><option value="false">不分批</option><option value="true">分批发货</option></select></label>`:``}<label>发货方式<select name="shipping_mode"><option value="">稍后选择</option><option value="domestic_express">国内快递</option><option value="air_freight">国内空运</option><option value="domestic_sea">国内发海运</option><option value="domestic_sea_port">国内海运到港</option><option value="overseas_warehouse">海外仓发货</option></select></label><label>海运区域<select name="sea_region"><option value="">不适用</option><option value="non_europe">美国</option><option value="europe">非美国</option></select></label><label>海外仓方式<select name="overseas_method"><option value="">不适用</option><option value="express">快递</option><option value="truck">卡派</option></select></label><label class="wide">订单要求<textarea name="requirements"></textarea></label></div><datalist id="factoryList">${fac.map(x=>`<option value="${esc(x.name)}">`).join('')}<option value="${MANUAL_FACTORY_LABEL}"></option></datalist><datalist id="forwarderList">${fw.map(x=>`<option value="${esc(x.name)}">`).join('')}</datalist><p class="error"></p><button class="primary">保存订单</button></form>`}
async function uploadDeliveryProof(orderId,file){if(!file?.size)throw Error('请选择签收证明图片');const path=`${orderId}/delivery-proof-${crypto.randomUUID()}-${file.name}`,encoded=path.split('/').map(encodeURIComponent).join('/');const r=await fetch(`${cfg.url}/storage/v1/object/order-images/${encoded}`,{method:'POST',headers:{apikey:cfg.key,Authorization:`Bearer ${session.access_token}`,'Content-Type':file.type},body:file});if(!r.ok)throw Error('签收证明上传失败');await api('/rest/v1/order_images',{method:'POST',body:JSON.stringify({order_id:orderId,object_path:path,file_name:'签收证明 · '+file.name})})}
function factoryProductionHtml(o){const rows=factoryRowsForOrder(o);if(!rows.length)return '';return `<section class="factory-production"><div class="factory-production-head"><div><p class="kicker">FACTORY PRODUCTION</p><h3>工厂生产进度</h3></div><span>${rows.filter(x=>x.completed_at).length} / ${rows.length} 已完成</span></div><div class="factory-production-list">${rows.map(row=>{const level=row.completed_at?'done':deadlineAlertLevel(o,row.deadline_at,'production');return `<article class="${level}"><div><b>${esc(row.factory_name)}</b><span>${row.completed_at?'完成：'+new Date(row.completed_at).toLocaleDateString('zh-CN'):row.deadline_at?'截止：'+new Date(row.deadline_at).toLocaleDateString('zh-CN'):'等待进入生产'}</span></div>${profile.role==='follower'&&o.current_step==='production'&&!row.completed_at?`<button type="button" data-complete-factory="${row.id}">确认完成</button>`:''}</article>`}).join('')}</div></section>`}
function batchShippingHtml(o){const rows=shipmentRowsForOrder(o);if(!rows.length)return '';return `<section class="batch-shipping"><div class="batch-shipping-head"><div><p class="kicker">SPLIT SHIPMENTS</p><h3>分批物流</h3></div><span>${rows.filter(x=>x.completed_at).length} / ${rows.length} 已送达</span></div><div class="batch-shipping-list">${rows.map(row=>{const level=row.completed_at?'done':stageAlertLevel(row),number=shipmentCurrentNumber(row,'last_mile')||shipmentCurrentNumber(row,'ocean_transit')||((flowFor(row).includes('tracking')||row.shipping_mode==='air_freight')?row.tracking_no:'')||'';return `<article class="${level}"><div class="batch-title"><b>${esc(row.batch_name)}</b><span>${row.quantity} 件 · ${esc(row.forwarder_name||'-')}</span></div><div class="batch-state"><strong>${row.completed_at?(row.shipping_mode==='domestic_sea_port'?'已到港':'已送达'):esc(displayStepLabel(row))}</strong><span>${row.completed_at?'完成：'+new Date(row.completed_at).toLocaleDateString('zh-CN'):row.step_deadline?'截止：'+new Date(row.step_deadline).toLocaleDateString('zh-CN'):'等待设置'}</span>${number?`<small>单号：${esc(number)}</small>`:''}${row.blower_tracking_no?`<small>风机／气泵单号：${esc(row.blower_tracking_no)}</small>`:''}</div>${profile.role==='follower'&&!row.completed_at?`<button type="button" data-advance-shipment="${row.id}">操作本批次</button>`:''}</article>`}).join('')}</div></section>`}
const INTERNAL_RESOURCES={inventory:{title:'库存表',kicker:'INVENTORY'},logistics:{title:'物流参数表',kicker:'LOGISTICS PARAMETERS'}};
const RESOURCE_META_KEY='__cargo_pulse_resource_meta__';
const DEFAULT_FORWARDER_SCORES=[['东盛',80,80],['递四方',70,80],['善善',70,80],['讯飞',75,65],['众一',60,75],['嘉诚',20,70]].map(([name,reliability,channel])=>({name,reliability,channel}));
function bindInternalResourceLinks(){const plainClick=event=>event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey;document.querySelectorAll('.resource-links a').forEach(link=>{const key=link.textContent.trim()==='库存'?'inventory':link.textContent.trim()==='物流参数'?'logistics':null;if(!key)return;link.href=`${location.pathname}?resource=${encodeURIComponent(key)}`;link.target='_blank';link.rel='noopener';link.dataset.internalResource=key;const warm=()=>void loadInternalResourceRow(key).catch(()=>{});link.addEventListener('pointerenter',warm,{once:true});link.addEventListener('focus',warm,{once:true});link.addEventListener('touchstart',warm,{once:true,passive:true});link.onclick=event=>{if(!plainClick(event))return;event.preventDefault();openInternalResource(key)}});const button=document.querySelector('#imageResource');if(button){const link=document.createElement('a');link.id='imageResourceLink';link.href='https://bj36080.apps.aliyunfile.com/disk/s/vdvrmrh6Xnh?pwd=5863160&domainId=bj36080';link.target='_blank';link.rel='noopener';link.textContent=button.textContent;link.onclick=event=>{if(!plainClick(event))return;event.preventDefault();const dialog=$('#resourceDialog');dialog.innerHTML='<div class="resource-modal"><button class="x">×</button><p class="kicker">IMAGE DOWNLOAD</p><h2>图片下载</h2><p>打开下载页面后请输入以下密码。</p><div class="password-box"><span>访问密码</span><b>5863160</b><button id="copyPassword">复制密码</button></div><a class="primary resource-open" href="https://bj36080.apps.aliyunfile.com/disk/s/vdvrmrh6Xnh?pwd=5863160&domainId=bj36080" target="_blank" rel="noopener">打开图片下载</a></div>';dialog.showModal();dialog.querySelector('.x').onclick=()=>dialog.close();dialog.querySelector('#copyPassword').onclick=async event=>{await navigator.clipboard.writeText('5863160');event.target.textContent='已复制'}};button.replaceWith(link)}}
function splitResourceCsvLine(line){const cells=[];let cell='',quoted=false;for(let i=0;i<line.length;i++){const char=line[i];if(char==='"'){if(quoted&&line[i+1]==='"'){cell+='"';i++}else quoted=!quoted}else if(char===','&&!quoted){cells.push(cell.trim());cell=''}else cell+=char}cells.push(cell.trim());return cells}
function parseResourceTable(text){const lines=String(text||'').replace(/\r\n?/g,'\n').split('\n').filter(line=>line.trim());if(!lines.length)throw Error('请先粘贴表格内容');const tabbed=lines.some(line=>line.includes('\t')),matrix=lines.map(line=>(tabbed?line.split('\t'):splitResourceCsvLine(line)).map(cell=>cell.trim()));const width=Math.max(...matrix.map(row=>row.length)),headers=Array.from({length:width},(_,i)=>matrix[0][i]||`列 ${i+1}`),rows=matrix.slice(1).map(row=>Array.from({length:width},(_,i)=>row[i]||''));return {headers,rows}}
function normalizeResourceSheet(sheet,index=0){const headers=Array.isArray(sheet?.headers)?sheet.headers.map(String):[],width=headers.length,rows=(Array.isArray(sheet?.rows)?sheet.rows:[]).filter(Array.isArray).map(values=>Array.from({length:width},(_,i)=>String(values[i]??''))),rowIds=rows.map((_,rowIndex)=>String(sheet?.rowIds?.[rowIndex]||sheet?.row_ids?.[rowIndex]||`sheet-${index+1}-row-${rowIndex+1}`));return {id:String(sheet?.id||`sheet-${index+1}`),name:String(sheet?.name||`表 ${index+1}`),headers,rows,rowIds}}
function normalizeResourceRow(row){const rawRows=Array.isArray(row?.rows)?row.rows:[],meta=rawRows.find(value=>value&&typeof value==='object'&&!Array.isArray(value)&&value[RESOURCE_META_KEY]),legacy=normalizeResourceSheet({headers:row?.headers,rows:rawRows.filter(Array.isArray),rowIds:meta?.row_ids||row?.rowIds,name:'表 1'},0),sourceSheets=Array.isArray(meta?.sheets)&&meta.sheets.length?meta.sheets:Array.isArray(row?.sheets)&&row.sheets.length?row.sheets:[legacy],sheets=sourceSheets.map(normalizeResourceSheet),activeSheetId=String(row?.activeSheetId||sheets[0].id),active=sheets.find(sheet=>sheet.id===activeSheetId)||sheets[0],rawImages=Array.isArray(meta?.images)?meta.images:Array.isArray(row?.allImages)?row.allImages:Array.isArray(row?.images)?row.images:[],allImages=rawImages.filter(image=>image?.object_path).map(image=>({object_path:String(image.object_path),file_name:String(image.file_name||'资料图片'),row_id:String(image.row_id||'')})),activeRows=new Set(active.rowIds),images=allImages.filter(image=>activeRows.has(image.row_id)),forwarderScores=Array.isArray(meta?.forwarder_scores)?meta.forwarder_scores:row?.forwarderScores||[],forwarderIssueOrderIds=Array.isArray(meta?.forwarder_issue_order_ids)?meta.forwarder_issue_order_ids:row?.forwarderIssueOrderIds||[];return {...row,...active,sheets,activeSheetId:active.id,allImages,images,forwarderScores,forwarderIssueOrderIds}}
function storedResourceRows(row){const sheets=(row.sheets?.length?row.sheets:[normalizeResourceSheet(row)]).map(normalizeResourceSheet),first=sheets[0],images=row.allImages||row.images||[];return [...first.rows,{[RESOURCE_META_KEY]:1,row_ids:first.rowIds,images,sheets:sheets.map(sheet=>({id:sheet.id,name:sheet.name,headers:sheet.headers,rows:sheet.rows,row_ids:sheet.rowIds})),forwarder_scores:row.forwarderScores||[],forwarder_issue_order_ids:row.forwarderIssueOrderIds||[]}]}
function resourceSheetTabsHtml(row,editable,editing){return `<div class="resource-sheet-tabs ${editable&&!editing?'sortable':''}" role="tablist">${row.sheets.map(sheet=>`<span class="resource-sheet-tab ${sheet.id===row.activeSheetId?'active':''}" data-resource-sheet-tab="${esc(sheet.id)}" ${editable&&!editing?'draggable="true" title="拖动调整子表顺序"':''}><button type="button" role="tab" data-resource-sheet="${esc(sheet.id)}" ${editing?'disabled':''}>${esc(sheet.name)}<small>${sheet.rows.length}</small></button>${editable&&!editing&&row.sheets.length>1?`<button type="button" class="delete-sheet" data-delete-resource-sheet="${esc(sheet.id)}" aria-label="删除 ${esc(sheet.name)}" title="删除子表">×</button>`:''}</span>`).join('')}${editable&&!editing?'<button type="button" class="add-sheet" id="addResourceSheet">＋ 新建子表</button>':''}</div>`}
function imagesForResourceRow(row,rowId){return row.images.map((image,index)=>({image,index})).filter(item=>item.image.row_id===rowId)}
function resourceRowImagesHtml(row,rowId){const images=imagesForResourceRow(row,rowId);if(!images.length)return '<span class="resource-no-row-image">—</span>';return `<div class="resource-row-thumbnails">${images.map(({image,index})=>`<a data-resource-image="${index}" title="${esc(image.file_name)}"><span class="resource-image-placeholder">加载中</span></a>`).join('')}</div>`}
function resourceColumnValues(row,column){return [...new Set(row.rows.map(values=>String(values[column]??'')))].sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true,sensitivity:'base'}))}
function resourceColumnFilterEnabled(key,header){const name=String(header||'').trim();if(key==='logistics')return ['产品名称','工厂'].includes(name);if(key==='inventory')return !['目前库存','当前库存'].includes(name);return true}
function resourceColumnClass(key,header){if(key!=='logistics')return '';const name=String(header||'').trim(),classes={'产品名称':'resource-col-product','产品尺寸':'resource-col-size','尺寸':'resource-col-size','重量':'resource-col-weight','打包尺寸':'resource-col-package','风机':'resource-col-blower','工厂':'resource-col-factory'};return classes[name]||'resource-col-other'}
function resourceFilteredEntries(row,query='',filters={},productKeyword=''){
 const keyword=query.trim().toLowerCase();
 const product=productKeyword.trim().toLowerCase();
 const productColumn=product?row.headers.findIndex(header=>String(header).trim()==='产品名称'):-1;
 return row.rows.map((values,index)=>({values,index,rowId:row.rowIds[index]})).filter(entry=>
  (productColumn<0||String(entry.values[productColumn]??'').toLowerCase().includes(product))&&
  Object.entries(filters).every(([column,value])=>String(entry.values[Number(column)]??'')===value)&&
  (!keyword||entry.values.some(value=>String(value).toLowerCase().includes(keyword))||imagesForResourceRow(row,entry.rowId).some(({image})=>image.file_name.toLowerCase().includes(keyword)))
 );
}
function resourceTableRowsHtml(row,entries,key){return entries.length?entries.map(({values,index,rowId})=>`<tr><td class="resource-row-number">${index+1}</td><td class="resource-images-column">${resourceRowImagesHtml(row,rowId)}</td>${values.map((value,column)=>`<td class="${resourceColumnClass(key,row.headers[column])}">${esc(value)}</td>`).join('')}</tr>`).join(''):`<tr class="resource-filter-empty"><td colspan="${row.headers.length+2}">没有符合条件的数据，请调整或清除筛选。</td></tr>`}
function resourceTableHtml(row,query='',filters={},key=row.resource_key,showFilters=true,productKeyword=''){if(!row.headers.length)return '<div class="internal-resource-empty"><b>暂时没有数据</b><span>跟单员可点击右上角“编辑页面”添加资料。</span></div>';const entries=resourceFilteredEntries(row,query,filters,productKeyword),body=resourceTableRowsHtml(row,entries,key);return `<div class="internal-table-scroll"><table class="internal-data-table resource-${esc(key||'table')}-table"><thead><tr><th class="resource-row-number">序号</th><th class="resource-images-column">产品图片</th>${row.headers.map((header,column)=>{const columnClass=resourceColumnClass(key,header);if(!showFilters||!resourceColumnFilterEnabled(key,header))return `<th class="${columnClass}"><span class="resource-column-title">${esc(header)}</span></th>`;const values=resourceColumnValues(row,column),selected=Object.hasOwn(filters,column)?filters[column]:null;return `<th class="${columnClass}"><span class="resource-column-title">${esc(header)}</span><select class="resource-column-filter ${selected!==null?'active':''}" data-resource-column-filter="${column}" aria-label="筛选${esc(header)}"><option value="">全部</option>${values.map((value,index)=>`<option value="${index}" data-filter-value="${esc(value)}" ${selected===value?'selected':''}>${esc(value||'（空白）')}</option>`).join('')}</select>${key==='logistics'&&String(header).trim()==='产品名称'?`<input class="resource-column-keyword ${productKeyword.trim()?'active':''}" type="search" data-resource-product-keyword="${column}" aria-label="按产品名称关键词筛选" placeholder="输入产品名称关键词" value="${esc(productKeyword)}" autocomplete="off">`:''}</th>`}).join('')}</tr></thead><tbody>${body}</tbody></table></div>`}
function resourceSheetView(row,sheet){const rowIds=new Set(sheet.rowIds);return {...row,...sheet,images:row.allImages.filter(image=>rowIds.has(image.row_id))}}
function resourceAllSearch(row,query,key){const groups=row.sheets.map(sheet=>{const view=resourceSheetView(row,sheet),count=resourceFilteredEntries(view,query).length;return {view,count}}).filter(group=>group.count);if(!groups.length)return {count:0,html:'<div class="internal-resource-empty"><b>所有子表均未找到相关内容</b><span>请尝试其他关键词。</span></div>'};return {count:groups.reduce((total,group)=>total+group.count,0),html:`<div class="resource-global-results">${groups.map(({view,count})=>`<section data-resource-search-sheet="${esc(view.id)}"><div class="resource-search-sheet-head"><b>${esc(view.name)}</b><span>${count} 条结果</span></div>${resourceTableHtml(view,query,{},key,false)}</section>`).join('')}</div>`}}
const resourceImageUrlCache=new Map();
async function hydrateResourceImageCard(card,image){const placeholder=card.querySelector('.resource-image-placeholder');if(!placeholder)return;try{let url=resourceImageUrlCache.get(image.object_path);if(!url){if(image.object_path.startsWith('tencent:'))url='/uploads/'+image.object_path.slice(8).split('/').map(encodeURIComponent).join('/');else{const encoded=image.object_path.split('/').map(encodeURIComponent).join('/'),signed=await api('/storage/v1/object/sign/order-images/'+encoded,{method:'POST',body:JSON.stringify({expiresIn:3600})});url=cfg.url+'/storage/v1'+signed.signedURL}resourceImageUrlCache.set(image.object_path,url)}card.href=url;card.target='_blank';card.rel='noopener';placeholder.outerHTML=`<img src="${url}" alt="${esc(image.file_name)}" loading="lazy" decoding="async">`}catch(error){placeholder.textContent='失败'}}
function loadResourceImages(dialog,row){dialog._resourceImageObserver?.disconnect();const targets=[];for(const [index,image] of row.images.entries())for(const card of dialog.querySelectorAll(`[data-resource-image="${index}"]`))if(card.querySelector('.resource-image-placeholder'))targets.push({card,image});if(!('IntersectionObserver'in window)){targets.forEach(({card,image})=>hydrateResourceImageCard(card,image));return}const lookup=new Map(targets.map(item=>[item.card,item.image])),observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(!entry.isIntersecting)return;observer.unobserve(entry.target);hydrateResourceImageCard(entry.target,lookup.get(entry.target))}),{rootMargin:'320px 0px'});dialog._resourceImageObserver=observer;targets.forEach(({card})=>observer.observe(card))}
function resourceImageFiles(items){return Array.from(items||[]).map(item=>item.kind==='file'?item.getAsFile():item).filter(file=>file?.size&&String(file.type).startsWith('image/'))}
function resourceLocalId(){return globalThis.crypto?.randomUUID?.()||`resource-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}
async function resourceImageSource(file){if('createImageBitmap'in window)return createImageBitmap(file,{imageOrientation:'from-image'});const url=URL.createObjectURL(file),image=new Image();try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('无法读取图片'));image.src=url});return image}finally{URL.revokeObjectURL(url)}}
function resourceCanvasBlob(canvas,type,quality){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('图片压缩失败')),type,quality))}
async function compressResourceImage(file,allowLarge=false){if(!String(file.type||'').startsWith('image/'))throw Error(`${file.name||'文件'} 不是图片`);if(!allowLarge&&file.size>15*1024*1024)throw Error(`${file.name||'图片'} 超过 15MB`);const side=300,target=20*1024,source=await resourceImageSource(file),sourceWidth=source.width||source.naturalWidth,sourceHeight=source.height||source.naturalHeight;if(!sourceWidth||!sourceHeight)throw Error(`${file.name||'图片'} 无法读取`);const isSmall=sourceWidth<=side&&sourceHeight<=side,canKeepOriginal=isSmall&&file.size<=target&&['image/webp','image/jpeg','image/png'].includes(file.type);if(canKeepOriginal){source.close?.();return file}const canvas=document.createElement('canvas'),scale=isSmall?1:Math.min(side/sourceWidth,side/sourceHeight),width=Math.max(1,Math.round(sourceWidth*scale)),height=Math.max(1,Math.round(sourceHeight*scale));canvas.width=isSmall?width:side;canvas.height=isSmall?height:side;const context=canvas.getContext('2d',{alpha:false});context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(source,Math.round((canvas.width-width)/2),Math.round((canvas.height-height)/2),width,height);let blob;for(const quality of [.82,.7,.58,.46,.34,.24,.16,.1,.06,.03]){blob=await resourceCanvasBlob(canvas,'image/webp',quality);if(blob.size<=target)break}source.close?.();if(!blob||blob.size>target)throw Error(`${file.name||'图片'} 无法压缩到 20KB 以内`);const base=String(file.name||'product').replace(/\.[^.]+$/,'').replace(/[^a-zA-Z0-9._-]+/g,'_')||'product';return new File([blob],`${base}.webp`,{type:'image/webp',lastModified:Date.now()})}
async function uploadResourceImage(key,originalFile){const file=await compressResourceImage(originalFile),response=await fetch(`/api/resource-image?key=${encodeURIComponent(key)}`,{method:'POST',headers:{Authorization:`Bearer ${session.access_token}`,'Content-Type':file.type||'image/webp'},body:file}),result=await response.json().catch(()=>({}));if(!response.ok)throw Error(result.error||`${originalFile.name||'图片'} 上传失败`);return {object_path:result.object_path,file_name:originalFile.name||'产品图片'}}
function resourceEditGridHtml(state){return `<div class="resource-excel-scroll"><table class="resource-excel-grid"><thead><tr><th class="excel-select"><input type="checkbox" data-select-all-rows aria-label="全选所有行" ${state.rows.length&&state.selected.size===state.rows.length?'checked':''}></th><th class="excel-corner">#</th><th class="excel-image-head">产品图片</th>${state.headers.map((header,index)=>`<th><div><input value="${esc(header)}" data-grid-header="${index}" aria-label="第 ${index+1} 列表头"><span class="excel-column-actions"><button type="button" data-insert-grid-column-before="${index}" title="在左侧插入列">←＋</button><button type="button" data-insert-grid-column-after="${index}" title="在右侧插入列">＋→</button><button type="button" data-delete-grid-column="${index}" title="删除此列">×</button></span></div></th>`).join('')}<th class="excel-actions-head">操作</th></tr></thead><tbody>${state.rows.map((values,rowIndex)=>{const rowId=state.rowIds[rowIndex];return `<tr data-grid-row="${rowIndex}" data-row-id="${rowId}" class="${state.selected.has(rowId)?'selected':''}"><td class="excel-select"><input type="checkbox" data-select-grid-row="${rowId}" aria-label="选择第 ${rowIndex+1} 行" ${state.selected.has(rowId)?'checked':''}></td><th class="excel-row-number">${rowIndex+1}</th><td class="excel-row-images"><div>${imagesForResourceRow(state,rowId).filter(({image})=>!state.removed.has(image.object_path)).map(({image,index})=>`<span class="excel-image-chip"><a data-resource-image="${index}"><i class="resource-image-placeholder">加载中</i></a><button type="button" data-remove-resource-image="${index}" title="移除图片">×</button></span>`).join('')}${state.staged.filter(item=>item.rowId===rowId).map(item=>`<span class="excel-image-chip staged"><img src="${item.url}" alt="${esc(item.file.name)}"><button type="button" data-remove-staged="${item.id}" title="移除图片">×</button></span>`).join('')}<label class="excel-row-upload">＋ 上传<input type="file" accept="image/*" multiple data-row-image-input="${rowId}"></label></div></td>${values.map((value,columnIndex)=>`<td><input value="${esc(value)}" data-grid-cell="${rowIndex}:${columnIndex}" aria-label="第 ${rowIndex+1} 行第 ${columnIndex+1} 列"></td>`).join('')}<td class="excel-row-actions"><button type="button" data-insert-grid-row-before="${rowIndex}" title="在上方插入行">↑＋</button><button type="button" data-insert-grid-row-after="${rowIndex}" title="在下方插入行">＋↓</button><button type="button" data-delete-grid-row="${rowIndex}">删除</button></td></tr>`}).join('')}</tbody></table></div>`}
function readResourceEditGrid(dialog,state){state.headers=Array.from(dialog.querySelectorAll('[data-grid-header]')).map(input=>input.value.trim());state.rows=Array.from(dialog.querySelectorAll('[data-grid-row]')).map(tr=>Array.from(tr.querySelectorAll('[data-grid-cell]')).map(input=>input.value));state.rowIds=Array.from(dialog.querySelectorAll('[data-grid-row]')).map(tr=>tr.dataset.rowId)}
function clipboardGrid(text){return String(text||'').replace(/\r\n?/g,'\n').split('\n').filter((line,index,lines)=>line.length||index<lines.length-1).map(line=>line.split('\t'))}
async function resourceClipboardTable(data){const html=data?.getData('text/html')||'',plain=data?.getData('text/plain')||'',files=resourceImageFiles(data?.items),documentCopy=html?new DOMParser().parseFromString(html,'text/html'):null,table=documentCopy?.querySelector('table'),placements=[];let matrix=table?Array.from(table.rows).map((tr,rowIndex)=>{Array.from(tr.querySelectorAll('img')).forEach(img=>placements.push({rowIndex:Math.max(0,rowIndex-1),src:img.getAttribute('src')||''}));return Array.from(tr.cells).map(cell=>String(cell.textContent||'').replace(/\s+/g,' ').trim())}):clipboardGrid(plain);if(matrix.length){const imageColumn=matrix[0].findIndex(value=>/^(产品)?图片$|^image$/i.test(String(value).trim()));if(imageColumn>=0)matrix=matrix.map(values=>values.filter((_,index)=>index!==imageColumn))}const images=[];for(let index=0;index<placements.length;index++){let file=files[index]||null;if(!file&&placements[index].src&&/^(data:|blob:|https:)/i.test(placements[index].src)){try{const blob=await fetch(placements[index].src).then(response=>response.blob());file=new File([blob],`粘贴图片-${index+1}.${(blob.type.split('/')[1]||'png').replace('jpeg','jpg')}`,{type:blob.type||'image/png'})}catch(error){}}if(file)images.push({rowIndex:placements[index].rowIndex,file})}if(!placements.length&&files.length){const dataRows=Math.max(1,matrix.length-1);files.forEach((file,index)=>images.push({rowIndex:Math.min(index,dataRows-1),file}))}return {matrix,images}}
function excelResourceText(value){if(value==null)return '';if(typeof value!=='object')return String(value);if(value.result!=null)return excelResourceText(value.result);if(value.text!=null)return String(value.text);if(Array.isArray(value.richText))return value.richText.map(part=>part.text||'').join('');if(value.hyperlink)return String(value.text||value.hyperlink);return String(value)}
function resourceXmlAttribute(tag,name){return tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`,'i'))?.[1]||''}
async function loadWpsCellImageMap(buffer,onProgress){const ZipModule=await import('jszip'),JSZip=ZipModule.default||ZipModule,zip=await JSZip.loadAsync(buffer),cellFile=zip.file('xl/cellimages.xml'),relsFile=zip.file('xl/_rels/cellimages.xml.rels');if(!cellFile||!relsFile)return new Map();const [cellXml,relsXml]=await Promise.all([cellFile.async('text'),relsFile.async('text')]),relations=new Map();for(const tag of relsXml.match(/<Relationship\b[^>]*>/gi)||[]){const id=resourceXmlAttribute(tag,'Id'),target=resourceXmlAttribute(tag,'Target');if(id&&target&&target!=='NULL')relations.set(id,target)}const mapped=new Map(),blocks=cellXml.match(/<(?:\w+:)?cellImage\b[\s\S]*?<\/(?:\w+:)?cellImage>/gi)||[];for(let index=0;index<blocks.length;index++){const block=blocks[index],nameTag=block.match(/<(?:\w+:)?cNvPr\b[^>]*>/i)?.[0]||'',blipTag=block.match(/<(?:\w+:)?blip\b[^>]*>/i)?.[0]||'',name=resourceXmlAttribute(nameTag,'name'),relationId=resourceXmlAttribute(blipTag,'r:embed'),target=relations.get(relationId);if(!name||!target)continue;onProgress?.(`正在读取并优化行内图片 ${index+1} / ${blocks.length}…`);const path=target.startsWith('/')?target.slice(1):target.startsWith('xl/')?target:`xl/${target.replace(/^\.\.\//,'')}`,entry=zip.file(path);if(!entry)continue;const bytes=await entry.async('uint8array'),rawExtension=path.split('.').pop()?.toLowerCase()||'png',extension=rawExtension==='jpeg'?'jpg':rawExtension,type=extension==='jpg'?'image/jpeg':`image/${extension}`,file=await compressResourceImage(new File([bytes],`行内图片-${index+1}.${extension}`,{type}),true);mapped.set(name,{file})}return mapped}
async function importExcelResourceSheet(workbook,sheet,cellImageMap,onProgress){const pictures=typeof sheet.getImages==='function'?sheet.getImages():[],pictureRows=new Map(),imageColumns=new Set();for(const picture of pictures){const sheetRow=Math.floor(picture.range?.tl?.nativeRow??0)+1,sheetColumn=Math.floor(picture.range?.tl?.nativeCol??0)+1;if(!pictureRows.has(sheetRow))pictureRows.set(sheetRow,[]);pictureRows.get(sheetRow).push(picture);imageColumns.add(sheetColumn)}sheet.eachRow((row,rowNumber)=>row.eachCell(cell=>{const formula=String(cell.value?.formula||cell.value?.result||''),id=formula.match(/DISPIMG\(\s*"([^"]+)"/i)?.[1],cellImage=id&&cellImageMap.get(id);if(!cellImage)return;if(!pictureRows.has(rowNumber))pictureRows.set(rowNumber,[]);pictureRows.get(rowNumber).push({cellImage});imageColumns.add(cell.col)}));let firstRow=1;while(firstRow<=Math.max(sheet.actualRowCount,1)){if(sheet.getRow(firstRow).values.some(value=>excelResourceText(value).trim()))break;firstRow++}let maxColumn=0;sheet.eachRow(row=>row.eachCell(cell=>{if(excelResourceText(cell.value).trim())maxColumn=Math.max(maxColumn,cell.col)}));if(!maxColumn)return null;const dataLastRow=Math.max(sheet.actualRowCount,...pictureRows.keys(),firstRow),textColumns=Array.from({length:maxColumn},(_,index)=>index+1).filter(column=>{const header=excelResourceText(sheet.getCell(firstRow,column).value).trim();if(/^(产品)?图片$|^image$/i.test(header))return false;if(!imageColumns.has(column))return true;for(let rowNumber=firstRow;rowNumber<=dataLastRow;rowNumber++)if(excelResourceText(sheet.getCell(rowNumber,column).value).trim()&&!/DISPIMG\(/i.test(excelResourceText(sheet.getCell(rowNumber,column).value)))return true;return false}),headers=textColumns.map((column,index)=>excelResourceText(sheet.getCell(firstRow,column).value).trim()||`列 ${index+1}`),rows=[],images=[];for(let sheetRow=firstRow+1;sheetRow<=dataLastRow;sheetRow++){const values=textColumns.map(column=>excelResourceText(sheet.getCell(sheetRow,column).value).trim()),rowPictures=pictureRows.get(sheetRow)||[];if(!values.some(Boolean)&&!rowPictures.length)continue;const rowIndex=rows.length;rows.push(values);for(const [pictureIndex,picture] of rowPictures.entries()){let file=picture.cellImage?.file;if(!file){const media=workbook.getImage(picture.imageId);if(!media)continue;let bytes=media.bytes||media.buffer;if(!bytes&&media.base64)bytes=await fetch(media.base64).then(response=>response.arrayBuffer());if(!bytes)continue;const extension=String(media.extension||'png').replace('jpeg','jpg'),type=extension==='jpg'?'image/jpeg':`image/${extension}`;onProgress?.(`正在优化“${sheet.name}”第 ${rowIndex+1} 行图片…`);file=await compressResourceImage(new File([bytes],`${sheet.name}-第${rowIndex+1}行图片${pictureIndex+1}.${extension}`,{type}),true)}images.push({rowIndex,file})}}return rows.length?{name:sheet.name||'子表',matrix:[headers,...rows],images}:null}
async function importResourceWorkbook(file,onProgress){const ExcelModule=await import('exceljs'),ExcelJS=ExcelModule.default||ExcelModule,buffer=await file.arrayBuffer();onProgress?.('正在解析并压缩工作簿图片，请保持页面打开…');const cellImageMap=await loadWpsCellImageMap(buffer,onProgress),workbook=new ExcelJS.Workbook();onProgress?.('正在读取工作簿表格结构…');await workbook.xlsx.load(buffer);const sheets=[];for(const sheet of workbook.worksheets.filter(sheet=>sheet.name!=='WpsReserved_CellImgList')){onProgress?.(`正在读取子表“${sheet.name}”…`);const imported=await importExcelResourceSheet(workbook,sheet,cellImageMap,onProgress);if(imported)sheets.push(imported)}if(!sheets.length)throw Error('Excel 文件中没有识别到完整表格');return {...sheets[0],sheets}}
function genericResourceMatrix(XLSX,sheet){let matrix=XLSX.utils.sheet_to_json(sheet,{header:1,raw:false,defval:''}).map(values=>values.map(value=>String(value??'').trim()));while(matrix.length&&!matrix[matrix.length-1].some(Boolean))matrix.pop();if(matrix.length<2)return null;const width=Math.max(...matrix.map(values=>values.length)),imageColumn=matrix[0].findIndex(value=>/^(产品)?图片$|^image$/i.test(value));matrix=matrix.map(values=>Array.from({length:width},(_,index)=>String(values[index]??'')));return imageColumn>=0?matrix.map(values=>values.filter((_,index)=>index!==imageColumn)):matrix}
async function importResourceDataFile(file){const module=await import('@e965/xlsx'),XLSX=module.default||module,workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true}),sheets=workbook.SheetNames.map(name=>({name,matrix:genericResourceMatrix(XLSX,workbook.Sheets[name]),images:[]})).filter(sheet=>sheet.matrix);if(!sheets.length)throw Error('文件中没有识别到完整表格');return {...sheets[0],sheets}}
async function importResourceFile(file,onProgress){const extension=String(file.name.split('.').pop()||'').toLowerCase();if(['xlsx','xlsm'].includes(extension)){try{return await importResourceWorkbook(file,onProgress)}catch(error){console.warn('带图片解析失败，改用通用表格解析',error)}}return importResourceDataFile(file)}
function bindResourceWorkbookImport(dialog,state,status,draw){const input=dialog.querySelector('#resourceWorkbookInput');if(!input)return;input.addEventListener('change',async event=>{const file=event.target.files?.[0];if(!file)return;status.textContent='正在读取工作簿、子表和行内图片…';input.disabled=true;try{const imported=await importResourceFile(file,message=>status.textContent=message),sourceSheets=imported.sheets||[imported];state.staged.forEach(item=>URL.revokeObjectURL(item.url));state.staged=[];if(sourceSheets.length>1){state.allImages.forEach(image=>state.removed.add(image.object_path));const sheets=sourceSheets.map((source,index)=>{const rows=source.matrix.slice(1),rowIds=rows.map(()=>crypto.randomUUID()),id=crypto.randomUUID();source.images.forEach(item=>{const rowId=rowIds[item.rowIndex];if(rowId)state.staged.push({id:crypto.randomUUID(),rowId,file:item.file,url:URL.createObjectURL(item.file)})});return {id,name:String(source.name||`表 ${index+1}`),headers:source.matrix[0],rows,rowIds}});const first=sheets[0];state.replaceWorkbook=true;state.pendingSheets=sheets;state.sheetId=first.id;state.sheetName=first.name;state.headers=[...first.headers];state.rows=first.rows.map(values=>[...values]);state.rowIds=[...first.rowIds];state.images=[];state.selected.clear();draw();dialog.querySelector('.resource-editor-intro b').textContent=`导入工作簿：${sheets.length} 张子表`;status.textContent=`已识别 ${sheets.length} 张子表、${sheets.reduce((total,sheet)=>total+sheet.rows.length,0)} 行、${state.staged.length} 张图片，保存后自动生成页签`}else{const source=sourceSheets[0],headers=source.matrix[0],rows=source.matrix.slice(1);state.images.forEach(image=>state.removed.add(image.object_path));state.headers=headers;state.rows=rows;state.rowIds=rows.map(()=>crypto.randomUUID());state.staged=source.images.map(item=>({id:crypto.randomUUID(),rowId:state.rowIds[item.rowIndex],file:item.file,url:URL.createObjectURL(item.file)})).filter(item=>item.rowId);state.selected.clear();draw();status.textContent=`已导入 ${rows.length} 行、${headers.length} 列、${state.staged.length} 张图片，请确认后保存`}}catch(error){status.textContent='文件导入失败：'+error.message}finally{input.disabled=false;input.value=''}})}
async function reorderResourceSheets(key,orderedIds,activeSheetId){for(let attempt=0;attempt<5;attempt++){const latestRaw=(await api('/rest/v1/internal_resource_tables?resource_key=eq.'+key+'&select=*'))[0];if(!latestRaw)throw Error('没有找到表格数据');const latest=normalizeResourceRow({...latestRaw,activeSheetId}),byId=new Map(latest.sheets.map(sheet=>[sheet.id,sheet])),sheets=orderedIds.map(id=>byId.get(id)).filter(Boolean);for(const sheet of latest.sheets)if(!sheets.some(item=>item.id===sheet.id))sheets.push(sheet);const active=sheets.find(sheet=>sheet.id===activeSheetId)||sheets[0],nextRow={...latest,...active,sheets,activeSheetId:active.id},payload={resource_key:key,headers:sheets[0].headers,rows:storedResourceRows(nextRow),updated_at:new Date().toISOString(),updated_by:session.user.id},saved=await api('/rest/v1/internal_resource_tables?resource_key=eq.'+key+'&updated_at=eq.'+encodeURIComponent(latestRaw.updated_at),{method:'PATCH',body:JSON.stringify(payload)});if(saved[0])return {...saved[0],activeSheetId:active.id}}throw Error('多人同时操作，请重新拖动一次')}
async function deleteResourceSheetConcurrent(key,sheetId,activeSheetId){for(let attempt=0;attempt<5;attempt++){const latestRaw=(await api('/rest/v1/internal_resource_tables?resource_key=eq.'+key+'&select=*'))[0];if(!latestRaw)throw Error('没有找到表格数据');const latest=normalizeResourceRow({...latestRaw,activeSheetId}),removing=latest.sheets.find(sheet=>sheet.id===sheetId);if(!removing)throw Error('该子表已被其他人删除');if(latest.sheets.length<2)throw Error('至少需要保留一张子表');const sheets=latest.sheets.filter(sheet=>sheet.id!==sheetId),nextActiveId=activeSheetId===sheetId?sheets[0].id:activeSheetId,active=sheets.find(sheet=>sheet.id===nextActiveId)||sheets[0],removedIds=new Set(removing.rowIds),allImages=latest.allImages.filter(image=>!removedIds.has(image.row_id)),nextRow={...latest,...active,sheets,allImages,activeSheetId:active.id},payload={resource_key:key,headers:sheets[0].headers,rows:storedResourceRows(nextRow),updated_at:new Date().toISOString(),updated_by:session.user.id},saved=await api('/rest/v1/internal_resource_tables?resource_key=eq.'+key+'&updated_at=eq.'+encodeURIComponent(latestRaw.updated_at),{method:'PATCH',body:JSON.stringify(payload)});if(saved[0])return {...saved[0],activeSheetId:active.id}}throw Error('多人同时操作，请重新确认删除')}
function confirmResourceSheetDeletion(sheet){if(!confirm(`确定删除子表“${sheet.name}”吗？其中 ${sheet.rows.length} 条数据及关联图片会从页面中移除。`))return false;const typed=prompt(`第二次确认：请输入完整子表名称“${sheet.name}”`);if(typed!==sheet.name){if(typed!==null)alert('输入的名称不一致，已取消删除');return false}return true}
function renderInternalResourceDialog(dialog,key,inputRow,editing=false){
 const config=INTERNAL_RESOURCES[key],row=normalizeResourceRow(inputRow),editable=canEditInternalResources(),updated=row.updated_at?new Date(row.updated_at).toLocaleString('zh-CN'):'';
 const viewToolbar=`<div class="internal-resource-toolbar resource-global-search"><label class="resource-search"><span>⌕</span><input id="resourceSearch" type="search" placeholder="搜索全部 ${row.sheets.length} 张子表的内容或图片名"></label><button id="clearResourceFilters" type="button" hidden>清除筛选</button><span id="resourceSearchCount">当前表 ${row.rows.length} 条</span></div>`;
 const viewBody=`<div id="resourceTableView">${resourceTableHtml(row,'',{},key)}</div>${editable?'':'<p class="internal-readonly-note">当前为只读展示，如需更新请联系跟单员。</p>'}`;
 const editBody=`<section class="internal-resource-editor"><div class="resource-editor-intro"><div><b>编辑：${esc(row.name)}</b><span>支持 Excel、WPS、CSV 等常用表格文件；多 Sheet 自动生成多个子表。</span></div><em>图片绑定到数据行；保存时会自动压缩成网页快速加载版本。</em></div><div class="resource-import-methods"><label class="resource-workbook-import"><strong>导入 Excel 工作簿或替换当前子表</strong><span>.xlsx · .xls · .xlsm · .xlsb · .csv · .tsv · .ods</span><input id="resourceWorkbookInput" type="file" accept=".xlsx,.xls,.xlsm,.xlsb,.csv,.tsv,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/tab-separated-values"></label></div><div class="resource-excel-toolbar"><button id="addResourceRow" type="button">＋ 新增行</button><button id="addResourceColumn" type="button">＋ 新增列</button><button id="renameResourceSheet" type="button">重命名子表</button><button id="selectAllResourceRows" type="button">全选</button><button id="deleteSelectedResourceRows" class="danger" type="button" disabled>删除选中</button><span id="resourcePasteStatus">${row.rows.length} 行 · ${row.headers.length} 列</span></div><div id="resourceExcelGrid"></div><div class="resource-editor-footer"><span>图片与所在行绑定；保存时自动压缩，展示页按需加载。</span><button id="saveResourceTable" class="primary" type="button">保存页面</button></div></section>`;
 const actionButtons=!editing?(editable?'<button id="editResourcePage" class="primary" type="button">编辑页面</button>':''):'<button id="cancelResourceEdit" type="button">取消编辑</button>';
 dialog.innerHTML=`<div class="resource-modal internal-resource-modal ${editing?'is-editing':''}"><button class="x" type="button" aria-label="关闭">×</button><div class="internal-resource-head"><div><p class="kicker">${config.kicker}</p><h2>${config.title}</h2><p>${row.sheets.length} 张子表 · 当前 ${esc(row.name)} · ${row.rows.length} 条数据${row.images.length?` · ${row.images.length} 张图片`:''}${updated?` · 更新于 ${updated}`:''}</p></div><div class="internal-resource-actions">${actionButtons}</div></div>${editing?resourceSheetTabsHtml(row,editable,true)+editBody:viewToolbar+resourceSheetTabsHtml(row,editable,false)+viewBody}</div>`;
 dialog.querySelector('.x').onclick=()=>dialog.close();
 if(dialog.matches?.('.internal-resource-page-shell')){const back=dialog.querySelector('.x');back.textContent='← 返回订单中心';back.classList.add('resource-page-back');back.setAttribute('aria-label','返回订单中心')}
 dialog.querySelector('#editResourcePage')?.addEventListener('click',()=>renderResourceExcelEditor(dialog,key,row));
 dialog.querySelector('#cancelResourceEdit')?.addEventListener('click',()=>renderInternalResourceDialog(dialog,key,row,false));
 dialog.querySelectorAll('[data-resource-sheet]').forEach(button=>button.addEventListener('click',()=>renderInternalResourceDialog(dialog,key,{...row,activeSheetId:button.dataset.resourceSheet},false)));
 if(editable&&!editing){let draggedId='';const tabs=dialog.querySelector('.resource-sheet-tabs');tabs?.querySelectorAll('[data-resource-sheet-tab]').forEach(tab=>{tab.addEventListener('dragstart',event=>{if(event.target.closest('.delete-sheet')){event.preventDefault();return}draggedId=tab.dataset.resourceSheetTab;tab.classList.add('dragging');event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',draggedId)});tab.addEventListener('dragend',()=>{draggedId='';tabs.querySelectorAll('.dragging,.drag-over').forEach(item=>item.classList.remove('dragging','drag-over'))});tab.addEventListener('dragover',event=>{if(!draggedId||draggedId===tab.dataset.resourceSheetTab)return;event.preventDefault();event.dataTransfer.dropEffect='move';tabs.querySelectorAll('.drag-over').forEach(item=>item.classList.remove('drag-over'));tab.classList.add('drag-over')});tab.addEventListener('drop',async event=>{event.preventDefault();const targetId=tab.dataset.resourceSheetTab,sourceId=draggedId||event.dataTransfer.getData('text/plain');if(!sourceId||sourceId===targetId)return;const ids=row.sheets.map(sheet=>sheet.id).filter(id=>id!==sourceId),targetIndex=ids.indexOf(targetId),after=event.clientX>tab.getBoundingClientRect().left+tab.getBoundingClientRect().width/2;ids.splice(targetIndex+(after?1:0),0,sourceId);tabs.classList.add('saving-order');try{const saved=await reorderResourceSheets(key,ids,row.activeSheetId);renderInternalResourceDialog(dialog,key,saved,false)}catch(error){tabs.classList.remove('saving-order');alert('子表排序保存失败：'+error.message)}})})}
 dialog.querySelector('#addResourceSheet')?.addEventListener('click',()=>{const name=prompt('请输入新子表名称，例如：产品尺寸');if(!name?.trim())return;const sheet={id:crypto.randomUUID(),name:name.trim(),headers:['列 1'],rows:[['']],rowIds:[crypto.randomUUID()]};renderResourceExcelEditor(dialog,key,{...row,sheets:[...row.sheets,sheet],activeSheetId:sheet.id})});
 dialog.querySelectorAll('[data-delete-resource-sheet]').forEach(button=>button.addEventListener('click',async()=>{const removing=row.sheets.find(sheet=>sheet.id===button.dataset.deleteResourceSheet);if(!removing||row.sheets.length<2||!confirmResourceSheetDeletion(removing))return;button.disabled=true;button.textContent='…';try{const saved=await deleteResourceSheetConcurrent(key,removing.id,row.activeSheetId);renderInternalResourceDialog(dialog,key,saved,false)}catch(error){button.disabled=false;button.textContent='×';alert('删除子表失败：'+error.message)}}));
 const search=dialog.querySelector('#resourceSearch'),tableView=dialog.querySelector('#resourceTableView'),searchCount=dialog.querySelector('#resourceSearchCount'),clearFilters=dialog.querySelector('#clearResourceFilters'),filters={};
 let productKeyword='';
 const refreshResourceTable=(rowsOnly=false)=>{
  const query=search.value;
  dialog._resourceImageObserver?.disconnect();
  if(query.trim()){
   const results=resourceAllSearch(row,query,key);
   tableView.innerHTML=results.html;
   searchCount.textContent=`全部子表找到 ${results.count} 条`;
   clearFilters.hidden=true;
   tableView.querySelectorAll('[data-resource-search-sheet]').forEach(section=>{
    const sheet=row.sheets.find(item=>item.id===section.dataset.resourceSearchSheet);
    if(sheet)loadResourceImages(section,resourceSheetView(row,sheet));
   });
   return;
  }
  const entries=resourceFilteredEntries(row,'',filters,productKeyword);
  const active=Boolean(productKeyword.trim()||Object.keys(filters).length);
  const body=rowsOnly&&tableView.querySelector('tbody');
  if(body)body.innerHTML=resourceTableRowsHtml(row,entries,key);
  else tableView.innerHTML=resourceTableHtml(row,'',filters,key,true,productKeyword);
  searchCount.textContent=active?`当前表找到 ${entries.length} 条`:`当前表 ${row.rows.length} 条`;
  clearFilters.hidden=!active;
  loadResourceImages(dialog,row);
 };
 tableView?.addEventListener('change',event=>{
  const select=event.target.closest('[data-resource-column-filter]');
  if(!select)return;
  const column=select.dataset.resourceColumnFilter;
  if(select.value){
   filters[column]=select.selectedOptions[0].dataset.filterValue??'';
   const input=select.parentElement.querySelector('[data-resource-product-keyword]');
   if(input){productKeyword='';input.value='';input.classList.remove('active')}
  }else delete filters[column];
  select.classList.toggle('active',Boolean(select.value));
  refreshResourceTable(true);
 });
 const filterProduct=event=>{
  const input=event.target.closest('[data-resource-product-keyword]');
  if(!input||event.isComposing||input.value===productKeyword)return;
  productKeyword=input.value;
  const active=Boolean(productKeyword.trim());
  if(active){
   delete filters[input.dataset.resourceProductKeyword];
   const select=input.parentElement.querySelector('[data-resource-column-filter]');
   select.value='';
   select.classList.remove('active');
  }
  input.classList.toggle('active',active);
  refreshResourceTable(true);
 };
 tableView?.addEventListener('input',filterProduct);
 tableView?.addEventListener('compositionend',filterProduct);
 search?.addEventListener('input',()=>refreshResourceTable());
 clearFilters?.addEventListener('click',()=>{
  Object.keys(filters).forEach(column=>delete filters[column]);
  productKeyword='';
  refreshResourceTable();
 });
 if(!editing)refreshResourceTable();
}
async function saveResourceSheetConcurrent(key,row,state,currentSheet,keptImages,uploaded){for(let attempt=0;attempt<5;attempt++){const latestRows=await api('/rest/v1/internal_resource_tables?resource_key=eq.'+key+'&select=*'),latestRaw=latestRows[0];if(!latestRaw){if(row.resource_key)throw Error('Unable to reload the existing workbook. Reopen it before saving.');const sheets=state.replaceWorkbook?state.pendingSheets.map(sheet=>sheet.id===state.sheetId?currentSheet:sheet):[currentSheet],nextRow={...row,...currentSheet,sheets,allImages:[...keptImages,...uploaded],activeSheetId:currentSheet.id},first=sheets[0],payload={resource_key:key,headers:first.headers,rows:storedResourceRows(nextRow),updated_at:new Date().toISOString(),updated_by:session.user.id},saved=await api('/rest/v1/internal_resource_tables',{method:'POST',body:JSON.stringify(payload)});return {...(saved[0]||payload),activeSheetId:currentSheet.id}}const latest=normalizeResourceRow({...latestRaw,activeSheetId:state.sheetId});let sheets,allImages;if(state.replaceWorkbook){sheets=state.pendingSheets.map(sheet=>sheet.id===state.sheetId?currentSheet:sheet);allImages=[...keptImages,...uploaded]}else{const latestSheet=latest.sheets.find(sheet=>sheet.id===state.sheetId);if(!latestSheet)throw Error('当前页面已被其他人删除，请返回后重新打开');sheets=latest.sheets.map(sheet=>sheet.id===state.sheetId?currentSheet:sheet);const activeIds=new Set(latestSheet.rowIds);allImages=[...latest.allImages.filter(image=>!activeIds.has(image.row_id)),...keptImages,...uploaded]}const nextRow={...latest,...currentSheet,sheets,allImages,activeSheetId:currentSheet.id},first=sheets[0],payload={resource_key:key,headers:first.headers,rows:storedResourceRows(nextRow),updated_at:new Date().toISOString(),updated_by:session.user.id},saved=await api('/rest/v1/internal_resource_tables?resource_key=eq.'+key+'&updated_at=eq.'+encodeURIComponent(latestRaw.updated_at),{method:'PATCH',body:JSON.stringify(payload)});if(saved[0])return {...saved[0],activeSheetId:currentSheet.id}}throw Error('多人同时保存次数过多，请再次点击保存')}
function renderResourceExcelEditor(dialog,key,inputRow){
 const row=normalizeResourceRow(inputRow),state={...row,sheetId:row.activeSheetId,sheetName:row.name,headers:row.headers.length?[...row.headers]:['列 1'],rows:row.rows.length?row.rows.map(values=>[...values]):[['']],rowIds:row.rows.length?[...row.rowIds]:[crypto.randomUUID()],images:row.images.map(image=>({...image})),staged:[],removed:new Set(),selected:new Set()},statusText=()=>`${state.rows.length} 行 · ${state.headers.length} 列`;
 renderInternalResourceDialog(dialog,key,state,true);const grid=dialog.querySelector('#resourceExcelGrid'),status=dialog.querySelector('#resourcePasteStatus'),deleteSelected=dialog.querySelector('#deleteSelectedResourceRows');
 const draw=()=>{grid.innerHTML=resourceEditGridHtml(state);status.textContent=statusText();deleteSelected.disabled=!state.selected.size;deleteSelected.textContent=state.selected.size?`删除选中（${state.selected.size}）`:'删除选中';loadResourceImages(dialog,state);bindGrid()};
 const addFiles=(files,rowId)=>{for(const file of files){if(file.size>15*1024*1024){status.textContent=`${file.name||'图片'} 超过 15MB，未添加`;continue}state.staged.push({id:crypto.randomUUID(),rowId,file,url:URL.createObjectURL(file)})}draw()};
 const removeRows=indexes=>{const removing=new Set(indexes.map(index=>state.rowIds[index]));state.images.filter(image=>removing.has(image.row_id)).forEach(image=>state.removed.add(image.object_path));state.staged.filter(item=>removing.has(item.rowId)).forEach(item=>URL.revokeObjectURL(item.url));state.staged=state.staged.filter(item=>!removing.has(item.rowId));state.rows=state.rows.filter((_,index)=>!indexes.includes(index));state.rowIds=state.rowIds.filter((_,index)=>!indexes.includes(index));state.selected.clear();if(!state.rows.length){state.rows.push(Array(state.headers.length).fill(''));state.rowIds.push(crypto.randomUUID())}draw()};
 const pasteMatrix=(matrix,startRow,startColumn,headers=false)=>{if(!matrix.length)return;if(headers&&startColumn===0&&matrix.length>1){const oldIds=[...state.rowIds],nextRows=matrix.slice(1),nextIds=nextRows.map((_,index)=>oldIds[index]||crypto.randomUUID()),removedIds=oldIds.filter(id=>!nextIds.includes(id));state.images.filter(image=>removedIds.includes(image.row_id)).forEach(image=>state.removed.add(image.object_path));state.staged.filter(item=>removedIds.includes(item.rowId)).forEach(item=>URL.revokeObjectURL(item.url));state.staged=state.staged.filter(item=>!removedIds.includes(item.rowId));state.headers=[...matrix[0]];state.rows=nextRows.map(values=>Array.from({length:state.headers.length},(_,index)=>values[index]||''));state.rowIds=nextIds;state.selected.clear();draw();return}if(headers){while(state.headers.length<startColumn+matrix[0].length){state.headers.push(`列 ${state.headers.length+1}`);state.rows.forEach(values=>values.push(''))}matrix[0].forEach((value,column)=>state.headers[startColumn+column]=value);matrix=matrix.slice(1);startRow=0}while(state.rows.length<startRow+matrix.length){state.rows.push(Array(state.headers.length).fill(''));state.rowIds.push(crypto.randomUUID())}const needed=Math.max(0,...matrix.map(values=>startColumn+values.length));while(state.headers.length<needed){state.headers.push(`列 ${state.headers.length+1}`);state.rows.forEach(values=>values.push(''))}matrix.forEach((values,rowOffset)=>values.forEach((value,columnOffset)=>state.rows[startRow+rowOffset][startColumn+columnOffset]=value));draw()};
 const insertRow=index=>{readResourceEditGrid(dialog,state);state.rows.splice(index,0,Array(state.headers.length).fill(''));state.rowIds.splice(index,0,resourceLocalId());draw();const inserted=grid.querySelector(`[data-grid-row="${index}"]`);inserted?.classList.add('just-inserted');inserted?.scrollIntoView({block:'center'});inserted?.querySelector('[data-grid-cell]')?.focus();status.textContent=`已插入第 ${index+1} 行，请填写后保存页面`},insertColumn=index=>{readResourceEditGrid(dialog,state);state.headers.splice(index,0,`列 ${state.headers.length+1}`);state.rows.forEach(values=>values.splice(index,0,''));draw();const inserted=grid.querySelector(`[data-grid-header="${index}"]`);inserted?.closest('th')?.classList.add('just-inserted');inserted?.scrollIntoView({inline:'center',block:'nearest'});inserted?.focus();inserted?.select();status.textContent=`已插入第 ${index+1} 列，请填写列名后保存页面`};
 function bindGrid(){grid.querySelector('[data-select-all-rows]')?.addEventListener('change',event=>{readResourceEditGrid(dialog,state);state.selected=event.target.checked?new Set(state.rowIds):new Set();draw()});grid.querySelectorAll('[data-select-grid-row]').forEach(box=>box.addEventListener('change',()=>{readResourceEditGrid(dialog,state);box.checked?state.selected.add(box.dataset.selectGridRow):state.selected.delete(box.dataset.selectGridRow);draw()}));grid.querySelectorAll('[data-grid-cell]').forEach(input=>input.addEventListener('paste',event=>{const files=resourceImageFiles(event.clipboardData?.items),[rowIndex,columnIndex]=input.dataset.gridCell.split(':').map(Number);if(files.length){event.preventDefault();readResourceEditGrid(dialog,state);addFiles(files,state.rowIds[rowIndex]);return}const matrix=clipboardGrid(event.clipboardData?.getData('text/plain'));if(matrix.length&&(matrix.length>1||matrix[0].length>1)){event.preventDefault();readResourceEditGrid(dialog,state);pasteMatrix(matrix,rowIndex,columnIndex)}}));grid.querySelectorAll('[data-grid-header]').forEach(input=>input.addEventListener('paste',event=>{const matrix=clipboardGrid(event.clipboardData?.getData('text/plain'));if(matrix.length&&(matrix.length>1||matrix[0].length>1)){event.preventDefault();readResourceEditGrid(dialog,state);pasteMatrix(matrix,0,Number(input.dataset.gridHeader),true)}}));grid.querySelectorAll('[data-row-image-input]').forEach(input=>input.addEventListener('change',event=>{readResourceEditGrid(dialog,state);addFiles(resourceImageFiles(event.target.files),input.dataset.rowImageInput)}));grid.querySelectorAll('[data-remove-resource-image]').forEach(button=>button.onclick=()=>{readResourceEditGrid(dialog,state);state.removed.add(state.images[Number(button.dataset.removeResourceImage)].object_path);draw()});grid.querySelectorAll('[data-remove-staged]').forEach(button=>button.onclick=()=>{readResourceEditGrid(dialog,state);const item=state.staged.find(value=>value.id===button.dataset.removeStaged);if(item)URL.revokeObjectURL(item.url);state.staged=state.staged.filter(value=>value.id!==button.dataset.removeStaged);draw()});grid.querySelectorAll('[data-insert-grid-row-before]').forEach(button=>button.onclick=()=>insertRow(Number(button.dataset.insertGridRowBefore)));grid.querySelectorAll('[data-insert-grid-row-after]').forEach(button=>button.onclick=()=>insertRow(Number(button.dataset.insertGridRowAfter)+1));grid.querySelectorAll('[data-insert-grid-column-before]').forEach(button=>button.onclick=()=>insertColumn(Number(button.dataset.insertGridColumnBefore)));grid.querySelectorAll('[data-insert-grid-column-after]').forEach(button=>button.onclick=()=>insertColumn(Number(button.dataset.insertGridColumnAfter)+1));grid.querySelectorAll('[data-delete-grid-row]').forEach(button=>button.onclick=()=>{readResourceEditGrid(dialog,state);removeRows([Number(button.dataset.deleteGridRow)])});grid.querySelectorAll('[data-delete-grid-column]').forEach(button=>button.onclick=()=>{if(state.headers.length===1){status.textContent='至少保留一列';return}readResourceEditGrid(dialog,state);const index=Number(button.dataset.deleteGridColumn);state.headers.splice(index,1);state.rows.forEach(values=>values.splice(index,1));draw()})}
 dialog.querySelector('#addResourceRow').onclick=()=>insertRow(state.rows.length);dialog.querySelector('#addResourceColumn').onclick=()=>insertColumn(state.headers.length);dialog.querySelector('#selectAllResourceRows').onclick=()=>{readResourceEditGrid(dialog,state);state.selected=state.selected.size===state.rows.length?new Set():new Set(state.rowIds);draw()};deleteSelected.onclick=()=>{if(!state.selected.size||!confirm(`确定删除选中的 ${state.selected.size} 行吗？`))return;readResourceEditGrid(dialog,state);removeRows(state.rowIds.map((id,index)=>state.selected.has(id)?index:-1).filter(index=>index>=0))};dialog.querySelector('#renameResourceSheet').onclick=()=>{const name=prompt('请输入子表名称',state.sheetName);if(name?.trim()){state.sheetName=name.trim();dialog.querySelector('.resource-editor-intro b').textContent=`编辑：${state.sheetName}`}};
 dialog.querySelector('#saveResourceTable').onclick=async event=>{readResourceEditGrid(dialog,state);state.headers=state.headers.map((header,index)=>header||`列 ${index+1}`);const button=event.currentTarget;button.disabled=true;button.textContent='正在保存…';try{const keptImages=state.images.filter(image=>!state.removed.has(image.object_path)),uploaded=[];for(let index=0;index<state.staged.length;index++){status.textContent=`正在压缩并上传图片 ${index+1} / ${state.staged.length}…`;const uploadedImage=await uploadResourceImage(key,state.staged[index].file);uploaded.push({...uploadedImage,row_id:state.staged[index].rowId})}const currentSheet={id:state.sheetId,name:state.sheetName,headers:state.headers,rows:state.rows,rowIds:state.rowIds};status.textContent='正在合并其他人的最新修改…';const saved=await saveResourceSheetConcurrent(key,row,state,currentSheet,keptImages,uploaded);state.staged.forEach(item=>URL.revokeObjectURL(item.url));renderInternalResourceDialog(dialog,key,saved,false)}catch(error){button.disabled=false;button.textContent='保存页面';status.textContent='保存失败：'+error.message}};bindResourceWorkbookImport(dialog,state,status,draw);draw()}
async function loadInternalResourceRow(key,force=false){const cached=resourceDataCache.get(key);if(!force&&cached?.promise)return cached.promise;if(!force&&cached&&Object.prototype.hasOwnProperty.call(cached,'row')&&Date.now()-cached.savedAt<120000)return cached.row;const promise=api('/rest/v1/internal_resource_tables?resource_key=eq.'+key+'&select=*').then(rows=>{const row=rows[0]||null;resourceDataCache.set(key,{row,savedAt:Date.now()});return row}).catch(error=>{resourceDataCache.delete(key);throw error});resourceDataCache.set(key,{promise,savedAt:Date.now()});return promise}
let internalResourceAccess=null;
function canEditInternalResources(){return Boolean(session?.user?.id&&internalResourceAccess?.userId===session.user.id&&internalResourceAccess.can_edit)}
async function loadInternalResourcePermissions(){
 const userId=session?.user?.id;if(!userId)throw Error('请先登录');
 internalResourceAccess=null;
 let access;
 try{access=await api('/rest/v1/rpc/internal_resource_permissions',{method:'POST',body:'{}'})}
 catch(error){
  if(![400,404].includes(error.status))throw error;
  const [actor]=await api('/rest/v1/profiles?id=eq.'+encodeURIComponent(userId)+'&select=id,email,role');
  access={can_edit:Boolean(actor?.id===userId&&(actor.role==='follower'||String(actor.email||'').toLowerCase()===SUPERVISOR_EMAIL))};
 }
 if(session?.user?.id!==userId)throw Error('账号已切换，请重新打开表格');
 internalResourceAccess={userId,can_edit:access.can_edit===true};
 return internalResourceAccess;
}
async function openInternalResource(key,pushRoute=true){if(!session){$('#auth')?.showModal();return}if(pushRoute)history.pushState({},'',location.pathname+'?resource='+encodeURIComponent(key));const page=$('#app main'),config=INTERNAL_RESOURCES[key];if(!page||!config)return;page.className='internal-resource-page-shell';page.close=()=>{history.pushState({},'',location.pathname);render();resumePendingLiveSync()};page.innerHTML=`<div class="resource-modal internal-resource-modal resource-page-loading"><button class="x" type="button">← 返回订单中心</button><p class="kicker">${config.kicker}</p><h2>${config.title}</h2><p>正在读取站内表格…</p></div>`;page.querySelector('.x').onclick=()=>page.close();try{const [row]=await Promise.all([loadInternalResourceRow(key),loadInternalResourcePermissions()]);if($('#app main')!==page)return;renderInternalResourceDialog(page,key,row)}catch(error){page.innerHTML=`<div class="resource-modal internal-resource-modal"><button class="x resource-page-back" type="button">← 返回订单中心</button><p class="kicker">${config.kicker}</p><h2>${config.title}</h2><div class="resource-load-error"><b>站内表格尚未启用</b><span>请先在 Supabase SQL Editor 执行 internal-resource-tables-migration.sql。</span><small>${esc(error.message)}</small></div></div>`;page.querySelector('.x').onclick=()=>page.close()}}

async function updateForwarderAnalysisMeta(change){for(let attempt=0;attempt<5;attempt++){const raw=(await api('/rest/v1/internal_resource_tables?resource_key=eq.logistics&select=*'))[0];if(!raw)throw Error('物流参数数据尚未启用');const current=normalizeResourceRow(raw),next=change(current),payload={resource_key:'logistics',headers:next.sheets[0].headers,rows:storedResourceRows(next),updated_at:new Date().toISOString(),updated_by:session.user.id},saved=await api('/rest/v1/internal_resource_tables?resource_key=eq.logistics&updated_at=eq.'+encodeURIComponent(raw.updated_at),{method:'PATCH',body:JSON.stringify(payload)});if(saved[0])return normalizeResourceRow(saved[0])}throw Error('多人同时保存，请再试一次')}
async function rememberForwarderIssue(orderId){return updateForwarderAnalysisMeta(row=>({...row,forwarderIssueOrderIds:[...new Set([...row.forwarderIssueOrderIds,String(orderId)])]}))}
function forwarderAnalysisRows(meta,range=activeForwarderRange(),handoffs=new Map()){const canonical=name=>normalizeForwarderName(name).replace(/\s+/g,''),active=orders.filter(order=>!order.deleted_at),assignments=new Map();for(const order of active){const batches=shipmentRowsForOrder(order),shipments=batches.length?batches:[{...order,shipped_at:order.shipped_at||handoffs.get(order.id)}];const names=new Set(shipments.filter(shipment=>orderWithinForwarderRange(shipment,range)).map(shipment=>canonical(shipment.forwarder_name)||canonical(order.forwarder_name)).filter(Boolean));for(const name of names){if(!assignments.has(name))assignments.set(name,new Set());assignments.get(name).add(String(order.id))}}const issueIds=new Set([...meta.forwarderIssueOrderIds.map(String),...active.filter(order=>order.red_delay_cause==='forwarder').map(order=>String(order.id))]),scores=new Map();for(const score of (meta.forwarderScores.length?meta.forwarderScores:DEFAULT_FORWARDER_SCORES)){const key=canonical(score.name);if(key&&!scores.has(key))scores.set(key,score)}for(const name of assignments.keys()){if(!scores.has(name))scores.set(name,{name})}const total=[...assignments.values()].reduce((sum,ids)=>sum+ids.size,0);return [...scores.values()].map(score=>{const name=normalizeForwarderName(score.name),ids=assignments.get(canonical(name))||new Set(),abnormal=[...ids].filter(id=>issueIds.has(id)).length;return {name,total:ids.size,share:total?ids.size/total*100:0,abnormal,rate:ids.size?abnormal/ids.size*100:0}})}
async function loadLegacyShippingHandoffs(){
 const missing=new Set(orders.filter(order=>!order.deleted_at&&order.forwarder_name&&!order.shipped_at&&!shipmentRowsForOrder(order).length).map(order=>order.id));
 if(!missing.size)return new Map();
 const events=await allRows('/rest/v1/order_events?select=order_id,completed_at&step_key=in.(production,production_shipping,ready_to_ship,shipping_selection)&order=completed_at.asc,id.asc');
 return new Map(events.filter(event=>event.completed_at&&missing.has(event.order_id)).map(event=>[event.order_id,event.completed_at]));
}
async function openForwarderAnalysis(pushRoute=true){if(!session||!canFollowOrders()){if(pushRoute)history.pushState({},'',location.pathname);render();resumePendingLiveSync();return}if(pushRoute)history.pushState({},'',location.pathname+'?forwarder-analysis=1');const page=$('#app main');if(!page)return;page.className='forwarder-analysis-page';page.innerHTML='<section class="forwarder-analysis-loading"><b>正在读取货代分析…</b></section>';try{const [raw]=await Promise.all([loadInternalResourceRow('logistics'),homeRelationsPromise]);if(!homeRelationsReady||deliveryProofsError&&!shipmentFeatureReady)throw Error('分批发货资料尚未加载，请重试');const meta=normalizeResourceRow(raw),handoffs=await loadLegacyShippingHandoffs(),rows=forwarderAnalysisRows(meta,activeForwarderRange(),handoffs),fmt=value=>`${value.toFixed(1).replace(/\.0$/,'')}%`;page.innerHTML=`<section class="forwarder-analysis-shell"><div class="forwarder-analysis-head"><div><p class="kicker">FORWARDER ANALYSIS</p><h1>货代分析</h1><p>异常率按“曾被跟单标记为货代问题的订单 ÷ 该货代发货总数”计算；问题后续解决仍保留记录。</p></div><button id="closeForwarderAnalysis" type="button">← 返回订单中心</button></div><article class="analysis-card"><div class="analysis-card-head"><div><h2>发货占比与异常率</h2><span>共统计 ${rows.reduce((sum,row)=>sum+row.total,0)} 次货代订单归属</span></div></div><div class="analysis-table-scroll"><table class="forwarder-analysis-table"><thead><tr><th>货代</th><th>发货总数</th><th>发货占比</th><th>货代问题订单</th><th>异常率</th></tr></thead><tbody>${rows.map(row=>`<tr><th>${esc(row.name)}</th><td>${row.total}</td><td><span class="analysis-rate"><i style="width:${Math.min(100,row.share)}%"></i></span><b>${fmt(row.share)}</b></td><td>${row.abnormal}</td><td class="${row.rate>=20?'risk-high':row.rate>0?'risk-medium':''}">${fmt(row.rate)}</td></tr>`).join('')}</tbody></table></div></article></section>`;mountForwarderDateFilter(page,range=>renderForwarderVolumeRange(page,meta,range,handoffs));page.querySelector('#closeForwarderAnalysis').onclick=()=>{history.pushState({},'',location.pathname);render();resumePendingLiveSync()};}catch(error){page.innerHTML=`<section class="forwarder-analysis-loading error"><b>货代分析加载失败</b><span>${esc(error.message)}</span><button type="button">返回订单中心</button></section>`;page.querySelector('button').onclick=()=>{history.pushState({},'',location.pathname);render();resumePendingLiveSync()}}}
let forwarderAnalysisTableObserver=null,forwarderAnalysisObservedMain=null;
function sortForwarderVolumeTable(){const body=document.querySelector('.forwarder-analysis-page .forwarder-analysis-table tbody');if(!body)return;const rows=[...body.rows],sorted=[...rows].sort((a,b)=>(Number(b.cells[1]?.textContent)||0)-(Number(a.cells[1]?.textContent)||0));if(rows.every((row,index)=>row===sorted[index]))return;sorted.forEach(row=>body.appendChild(row))}
function watchForwarderAnalysisTable(){const main=$('#app main');if(!main||main===forwarderAnalysisObservedMain)return;forwarderAnalysisTableObserver?.disconnect();forwarderAnalysisTableObserver=new MutationObserver(sortForwarderVolumeTable);forwarderAnalysisObservedMain=main;forwarderAnalysisTableObserver.observe(main,{childList:true,subtree:true});sortForwarderVolumeTable()}
function renderForwarderAnalysisNav(){if(!session||!canFollowOrders())return;migrateLegacyForwarderName().catch(error=>console.warn('货代名称迁移失败',error));const links=document.querySelector('.resource-links');if(!links||links.querySelector('[data-forwarder-analysis]'))return;watchForwarderAnalysisTable();const link=document.createElement('a');link.href=location.pathname+'?forwarder-analysis=1';link.dataset.forwarderAnalysis='true';link.textContent='货代分析';links.prepend(link);link.addEventListener('click',event=>{if(event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;event.preventDefault();openForwarderAnalysis()});if(ordersReady&&new URLSearchParams(location.search).get('forwarder-analysis')==='1')openForwarderAnalysis(false)}
async function openWeeklyReport(pushRoute=true){if(session&&!profile){try{await (refreshInFlight||homeBoot)}catch{}}const allowed=session&&canOpenWeeklyReport(profile,isSupervisor());if(!allowed){if(new URLSearchParams(location.search).get('weekly-report')==='1')history.replaceState({},'',location.pathname);if(pushRoute){render();resumePendingLiveSync()}return}if(pushRoute)history.pushState({},'',location.pathname+'?weekly-report=1');const page=$('#app main');if(!page)return;page.className='weekly-report-page';page.innerHTML='<section class="weekly-report-loading"><b>正在读取周报…</b></section>';try{await mountWeeklyReport(page,{api,onClose(){history.pushState({},'',location.pathname);render();resumePendingLiveSync()}})}catch(error){if($('#app main')!==page)return;page.innerHTML=`<section class="weekly-report-loading"><b>周报加载失败</b><span>${esc(error.message||'读取失败')}</span><button type="button" id="closeWeeklyReport">返回订单中心</button></section>`;page.querySelector('#closeWeeklyReport').onclick=()=>{history.pushState({},'',location.pathname);render();resumePendingLiveSync()}}}

async function uploadShopifyProductImage(orderId,file,privateDraft=false){if(!file?.size)throw Error('请选择产品图片');const filename=String(file.name||'image').replace(/[^\w.\-]+/g,'_').replace(/\.{2,}/g,'.'),extension=filename.match(/\.[a-z\d]{1,8}$/i)?.[0]||'',safeName=(filename.slice(0,filename.length-extension.length).slice(0,80-extension.length)||'image')+extension,path=`${orderId}/product-image-${privateDraft?'draft-'+profile.id+'--':''}${crypto.randomUUID()}-${safeName}`,encoded=path.split('/').map(encodeURIComponent).join('/');const response=await fetch(`${cfg.url}/storage/v1/object/order-images/${encoded}`,{method:'POST',headers:{apikey:cfg.key,Authorization:`Bearer ${session.access_token}`,'Content-Type':file.type||'application/octet-stream'},body:file,signal:privateDraft?AbortSignal.timeout(30_000):undefined});if(!response.ok){const error=await response.json().catch(()=>null);throw Error(error?.message||`产品图片上传失败（HTTP ${response.status}）`)}await api('/rest/v1/order_images',{method:'POST',body:JSON.stringify({order_id:orderId,object_path:path,file_name:'产品图片 · '+file.name}),signal:privateDraft?AbortSignal.timeout(30_000):undefined});return path}
async function showUploadedProductImages(container,orderId,loadedRows){try{const rows=loadedRows??await api('/rest/v1/order_images?order_id=eq.'+orderId+'&select=object_path,file_name');for(const row of rows){if(!String(row.object_path||'').includes('/product-image-'))continue;await appendUploadedProductPreview(container,row.object_path)}}catch{}}
function salespersonChoice(){const names=['Ella','Sherry','Demi','Rayna'],byEmail={'sales@inflatable-zone.com':'Ella','sherry@inflatable-zone.com':'Sherry','demi@inflatable-zone.com':'Demi','rayna@inflatable-zone.com':'Rayna'},email=String(profile?.email||'').toLowerCase();return [profile?.display_name,profile?.business_name,profile?.name,byEmail[email]].find(name=>names.includes(name))||''}
function isOrderSalesperson(order){if(!order||order.deleted_at||profile?.role!=='business')return false;const userId=String(session?.user?.id||profile?.id||'');if(!userId)return false;const explicit=[...new Set([order.business_id,order.business_user_id].filter(value=>value!=null&&String(value).trim()).map(String))];if(explicit.length)return explicit.length===1&&explicit[0]===userId;const assigned=String(order.business_name||'').trim().toLowerCase();if(!assigned)return String(order.created_by||'')===userId;return [salespersonChoice(),profile.business_name,profile.display_name,profile.name].some(name=>String(name||'').trim().toLowerCase()===assigned)}
const SALESPERSON_DETAIL_CUTOFF='2026-11-23';
function orderCardDate(order){const text=String(order?.order_date??'').trim();if(!text)return '';if(/^\d{4}-\d{2}-\d{2}$/.test(text))return text;const parsed=Date.parse(text);if(Number.isNaN(parsed)){const match=/^(\d{4}-\d{2}-\d{2})/.exec(text);return match?match[1]:''}return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(parsed))}
function salespersonOwnsOrderForm(order){if(!order||order.deleted_at||profile?.role!=='business'||isSupervisor())return false;if(order.current_step==='sales_supplement')return true;return isOrderSalesperson(order)}
function canOpenSalespersonPlaceDetail(order){const date=orderCardDate(order);return (date||(order?.current_step==='follower_create'?orderCardDate({order_date:order.step_started_at||order.created_at}):''))>=SALESPERSON_DETAIL_CUTOFF}
function salespersonCardActions(order){if(order?.current_step==='follower_create'&&followerFactorySaved(order)&&canFollowOrders()&&!order.deleted_at)return '<span class="card-order-actions"><button type="button" data-order-view="detail">查看详情</button></span>';if(!salespersonOwnsOrderForm(order))return '<i>查看详情 →</i>';if(order.current_step==='sales_supplement')return '<span class="card-order-actions"><button type="button" data-order-view="place">认领下单</button></span>';if(canOpenSalespersonPlaceDetail(order))return '<span class="card-order-actions"><button type="button" data-order-view="detail">查看详情</button><button type="button" data-order-view="place">下单详情</button></span>';return '<span class="card-order-actions"><button type="button" data-order-view="detail">查看详情</button></span>'}
function orderHasUnreadNotification(order){return userNotifications.some(item=>item.unread!==false&&item.order_id&&String(item.order_id)===String(order?.id))}
function unreadNotifications(){return userNotifications.filter(item=>item.unread!==false)}
function isOrderInfoUpdate(item){return item?.kind==='order_info_update'}
function unreadOrderUpdates(){return userNotifications.filter(item=>item.unread!==false&&isOrderInfoUpdate(item))}
function notificationBellHtml(){const unread=unreadNotifications(),count=unread.length,items=unread.length?unread.map(item=>`<button type="button" class="notify-item" data-notification="${esc(item.id)}" data-order-id="${esc(item.order_id||'')}"><i class="notify-item-dot" aria-hidden="true"></i><span><strong>${esc(item.title||'通知')}</strong><small>${esc(item.body||item.content||'')}</small></span></button>`).join(''):'<p class="notify-empty">暂无通知</p>';const markAll=isSupervisor()&&unreadOrderUpdates().length?`<button type="button" class="order-update-mark-all" data-order-update-mark-all="true">全部标记已读</button>`:'';return `<div class="notify-bell"><button type="button" id="notificationBell" aria-label="通知" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 3a5 5 0 0 0-5 5v2.2c0 .5-.2 1-.5 1.4L5 13.8V16h14v-2.2l-1.5-2.2c-.3-.4-.5-.9-.5-1.4V8a5 5 0 0 0-5-5zm0 18a2.4 2.4 0 0 0 2.35-2h-4.7A2.4 2.4 0 0 0 12 21z"/></svg>${count?`<span class="notify-badge">${count>99?'99+':count}</span>`:''}</button><div id="notificationPanel" class="notify-panel" hidden role="menu"><p class="notify-panel-title">通知</p>${markAll}${items}</div></div>`}
async function markAllOrderUpdatesRead(){if(!isSupervisor())return;const ids=unreadOrderUpdates().map(item=>item.id);if(!ids.length)return;await markNotificationsRead({ids})}
function syncNotificationChrome(){const current=$('#notificationBell')?.closest('.notify-bell'),open=current&&!$('#notificationPanel')?.hidden;if(current){current.outerHTML=notificationBellHtml();if(open){const panel=$('#notificationPanel');if(panel)panel.hidden=false;$('#notificationBell')?.setAttribute('aria-expanded','true')}}document.querySelectorAll('.order-card[data-order]').forEach(card=>{const unread=orderHasUnreadNotification({id:card.dataset.order}),dot=card.querySelector('.order-notify-dot');if(unread&&!dot){const status=card.querySelector('.card-status');if(status){const mark=document.createElement('i');mark.className='order-notify-dot';mark.setAttribute('aria-label','未读通知');status.append(mark)}}else if(!unread&&dot)dot.remove()});bindNotifications()}
async function markNotificationsRead(body){notificationMarksInFlight++;const markEpoch=++notificationMarkEpoch,previous=userNotifications;userNotifications=userNotifications.map(item=>{const hit=(body.ids||[]).map(String).includes(String(item.id))||(body.order_id&&String(item.order_id)===String(body.order_id));return hit&&item.unread!==false?{...item,unread:false}:item});syncNotificationChrome();try{await api('/rest/v1/rpc/user_notifications',{method:'POST',body:JSON.stringify({action:'mark_read',...body})})}catch(error){if(markEpoch===notificationMarkEpoch){userNotifications=previous;syncNotificationChrome()}console.warn('通知已读同步失败',error)}finally{notificationMarksInFlight--}}
function markOrderNotificationsRead(orderId){if(!orderHasUnreadNotification({id:orderId}))return Promise.resolve();return markNotificationsRead({order_id:orderId})}
async function loadUserNotifications(force=false){if(session?.user?.role==='finance')return;if(!session?.user?.id){userNotifications=[];notificationFresh=false;notificationWatchUserId='';syncNotificationChrome();return}if(session.user.id!==notificationWatchUserId)notificationWatchUserId=session.user.id;if(!force&&notificationFresh){syncNotificationChrome();return}const userId=session.user.id,epoch=++notificationEpoch,markEpoch=notificationMarkEpoch;notificationFresh=true;try{const data=await api('/rest/v1/rpc/user_notifications',{method:'POST',body:JSON.stringify({action:'list'})});if(epoch!==notificationEpoch||session?.user?.id!==userId||markEpoch!==notificationMarkEpoch||notificationMarksInFlight)return;userNotifications=Array.isArray(data?.notifications)?data.notifications:[];syncNotificationChrome()}catch(error){if(epoch===notificationEpoch)notificationFresh=false;console.warn('通知加载失败',error)}}
function refreshNotificationsIfStale(){return loadUserNotifications(false)}
function watchOrderUpdateNotifications(){if(watchOrderUpdateNotifications.started)return;watchOrderUpdateNotifications.started=true;setInterval(()=>{if(session?.user?.id&&!document.hidden)void loadUserNotifications(true)},8000);document.addEventListener('visibilitychange',()=>{if(!document.hidden&&session?.user?.id)void loadUserNotifications(true)});window.addEventListener('focus',()=>{if(session?.user?.id)void loadUserNotifications(true)})}
watchOrderUpdateNotifications();
async function openBellNotification(id,orderId){const panel=$('#notificationPanel'),bell=$('#notificationBell');if(panel)panel.hidden=true;bell?.setAttribute('aria-expanded','false');await markNotificationsRead({ids:[id]});if(orderId)openNotifiedOrder(orderId)}
function bindNotifications(){const bell=$('#notificationBell'),panel=$('#notificationPanel');if(!bell||!panel||bell.dataset.bound)return;bell.dataset.bound='true';bell.onclick=event=>{event.stopPropagation();const willOpen=panel.hidden;panel.hidden=!willOpen;bell.setAttribute('aria-expanded',String(willOpen))};panel.onclick=event=>event.stopPropagation();panel.querySelector('[data-order-update-mark-all]')?.addEventListener('click',async event=>{event.stopPropagation();await markAllOrderUpdatesRead()});panel.querySelectorAll('[data-notification]').forEach(button=>{button.onclick=async event=>{event.stopPropagation();await openBellNotification(button.dataset.notification,button.dataset.orderId)}})}
function openNotifiedOrder(orderId){const order=orders.find(item=>String(item.id)===String(orderId));if(!order)return;let card=document.querySelector('.order-card[data-order="'+orderId+'"]');if(!card){alertFilter='all';statusFilter=order.deleted_at?'trash':order.current_step==='completed'?'delivered':order.current_step==='business_placed'?'business_placed':'active';searchQuery=String(order.order_no||'');currentPage=1;notificationFresh=true;render();card=document.querySelector('.order-card[data-order="'+orderId+'"]')}card?.click()}
function mountSalespersonProductImages(form,order){const gallery=form.querySelector('.q-shopify-images');if(!gallery)return;let pending=Promise.resolve();const track=work=>{const run=pending.then(work,work);pending=run.then(()=>{},()=>{});return run};form.salespersonImageEdits=()=>pending;const errorBox=()=>form.querySelector('.error');const rememberUrls=urls=>{order.shopify_image_urls=urls;const cached=orders.find(row=>row.id===order.id);if(cached&&cached!==order)cached.shopify_image_urls=urls};const frame=(src,alt,remove)=>{const box=document.createElement('span');box.className='product-image-frame';const image=document.createElement('img');image.src=src;image.alt=alt;image.width=84;image.loading='lazy';image.referrerPolicy='no-referrer';const button=document.createElement('button');button.type='button';button.className='product-image-delete';button.textContent='删除';button.setAttribute('aria-label','删除图片');button.addEventListener('click',()=>{if(button.disabled)return;button.disabled=true;const boxError=errorBox();if(boxError)boxError.textContent='';track(async()=>{try{await remove();box.remove()}catch(caught){button.disabled=false;const failed=errorBox();if(failed)failed.textContent=caught.message||'删除图片失败'}})});box.append(image,button);gallery.append(box)};for(const url of Array.isArray(order.shopify_image_urls)?order.shopify_image_urls:[]){if(typeof url!=='string'||!url.startsWith('https://'))continue;frame(url,'Shopify 产品图片',async()=>{const saved=await api('/rest/v1/rpc/salesperson_supplement',{method:'POST',body:JSON.stringify({action:'remove_image',id:order.id,image_url:url})});rememberUrls(Array.isArray(saved.shopify_image_urls)?saved.shopify_image_urls:(order.shopify_image_urls||[]).filter(item=>item!==url))})}void track(async()=>{const rows=await api('/rest/v1/order_images?order_id=eq.'+encodeURIComponent(order.id)+'&select=object_path,file_name');for(const row of rows||[]){if(!String(row.object_path||'').includes('/product-image-'))continue;try{const encoded=String(row.object_path).split('/').map(encodeURIComponent).join('/'),signed=await api('/storage/v1/object/sign/order-images/'+encoded,{method:'POST',body:JSON.stringify({expiresIn:3600})});frame(`${cfg.url}/storage/v1${signed.signedURL}`,'产品图片',async()=>{await api('/rest/v1/rpc/salesperson_supplement',{method:'POST',body:JSON.stringify({action:'remove_image',id:order.id,object_path:row.object_path})})})}catch{}}}).catch(()=>{})}
async function orderProductImagePaths(orderId){
 const rows=await api('/rest/v1/order_images?order_id=eq.'+encodeURIComponent(orderId)+'&select=object_path');
 return (rows||[]).map(row=>row.object_path).filter(path=>String(path||'').includes('/product-image-'));
}
async function signedOrderProductImage(path){
 const encoded=String(path).split('/').map(encodeURIComponent).join('/');
 const signed=await api('/storage/v1/object/sign/order-images/'+encoded,{method:'POST',body:JSON.stringify({expiresIn:3600})});
 return cfg.url+'/storage/v1'+signed.signedURL;
}
function mountSalesOrderLines(form,order,{draftUploads=false}={}){
 mountOrderProductEditor(form,order,{
  upload:(id,file)=>uploadShopifyProductImage(id,file,draftUploads),
  listUploads:async id=>(await orderProductImagePaths(id)).filter(path=>!draftUploads||!path.includes('/product-image-draft-')),
  sign:signedOrderProductImage
 });
}
function salespersonDraftRequest(action, values={}){
 return api('/rest/v1/rpc/salesperson_order',{
  method:'POST',body:JSON.stringify({action,...values}),signal:AbortSignal.timeout(30_000)
 });
}
function bindSalespersonDraftForm(form, { saved, orderId, place }){
 const dialog=form.closest('dialog'),save=form.querySelector('[data-save-draft]'),submit=form.querySelector('button.primary');
 const status=form.querySelector('[data-draft-status]'),error=form.querySelector('.error');
 let updatedAt=saved?.updated_at||'',busy=false,dirty=false;
 const beforeUnload=event=>{event.preventDefault();event.returnValue=true};
 const edit=()=>{
  if(!dirty)window.addEventListener('beforeunload',beforeUnload);
  dirty=true;
  status.textContent='有未保存的更改';
 };
 form.addEventListener('input',edit);
 form.addEventListener('change',edit);
 form.addEventListener('click',event=>{
  if(event.target.closest('.product-image-delete,[data-add-product],[data-remove-product]'))edit();
 });
 const canClose=()=>!busy&&(!dirty||confirm('当前有未保存的更改。要关闭下单窗口吗？'));
 const cancel=event=>{if(!canClose())event.preventDefault()};
 dialog.addEventListener('cancel',cancel);
 dialog.addEventListener('close',()=>{
  dialog.removeEventListener('cancel',cancel);
  window.removeEventListener('beforeunload',beforeUnload);
 },{once:true});
 form.querySelector('.x').onclick=()=>{if(canClose())dialog.close()};
 if(saved)status.textContent='已恢复草稿';
 async function run(isDraft){
  if(busy)return;
  busy=true;
  save.disabled=true;
  submit.disabled=true;
  error.textContent='';
  try{
   const fields=Object.fromEntries(new FormData(form));
   form.inert=true;
   if(isDraft){
    status.textContent='正在保存草稿…';
    const id=await orderId();
    const products=await form.readOrderProducts(id,{draft:true});
    const result=await salespersonDraftRequest('save_draft',{...fields,id,products,draft_updated_at:updatedAt});
    updatedAt=result.updated_at;
    dirty=false;
    window.removeEventListener('beforeunload',beforeUnload);
    status.textContent='草稿已保存，可从「我的草稿」继续';
   }else{
    await place(fields,updatedAt);
   }
  }catch(caught){
   error.textContent=caught.name==='TimeoutError'?'网络响应超时，请保留窗口并重试。':caught.message;
   if(isDraft)status.textContent='草稿保存未确认，可重试';
  }finally{
   busy=false;
   form.inert=false;
   save.disabled=false;
   submit.disabled=false;
  }
 }
 save.onclick=()=>{void run(true)};
 form.onsubmit=event=>{event.preventDefault();void run(false)};
 submit.disabled=false;
}
async function loadSalespersonDraftDialog(action,values={}){
 const dialog=$('#orderDialog');
 dialog.innerHTML='<section class="salesperson-draft-panel"><button class="x" type="button">×</button><h2>我的草稿</h2><p role="status">正在加载…</p></section>';
 const panel=dialog.firstElementChild;
 panel.querySelector('.x').onclick=()=>dialog.close();
 if(!dialog.open)dialog.showModal();
 try{
  const result=await salespersonDraftRequest(action,values);
  return dialog.open&&dialog.firstElementChild===panel?{panel,result}:null;
 }catch(error){
  panel.querySelector('[role=status]').textContent=error.name==='TimeoutError'?'加载超时，请重新打开。':error.message;
  return null;
 }
}
async function openSalespersonDrafts(){
 const loaded=await loadSalespersonDraftDialog('list_drafts');
 if(!loaded)return;
 const {panel,result:drafts}=loaded;
 panel.querySelector('[role=status]').remove();
 if(!drafts.length){panel.insertAdjacentHTML('beforeend','<p>暂无已保存的草稿。</p>');return}
 const list=document.createElement('div');
 list.className='salesperson-draft-list';
 for(const draft of drafts){
  const button=document.createElement('button');
  button.type='button';
  button.textContent=[draft.shopify?'Shopify':'新建下单',draft.order_no,draft.product_name||'未填写产品名称'].filter(Boolean).join(' · ');
  button.onclick=()=>{
   void (draft.shopify?openShopifyPlace({id:draft.id}):openSavedSalespersonOrder(draft.id));
  };
  list.append(button);
 }
 panel.append(list);
}
async function openSavedSalespersonOrder(id){
 const loaded=await loadSalespersonDraftDialog('get_draft',{id});
 if(loaded?.result.draft)await openSalespersonOrder({...loaded.result.draft,id});
}
function renderCustomerDirectoryNav(){
 if(!session||(!isSupervisor()&&profile?.role!=='business'))return;
 const links=$('.resource-links');
 const link=document.createElement('a');
 link.href=location.pathname+'?customers=1';
 link.textContent='客户管理';
 links?.prepend(link);
 link.onclick=event=>{
  if(event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  history.pushState({},'',link.href);
  openCustomerDirectory();
 };
 if(new URLSearchParams(location.search).get('customers')==='1')openCustomerDirectory();
}
function openCustomerDirectory(){
 const page=$('#app main');
 if(!page||page.classList.contains('customer-directory-page'))return;
 page.className='customer-directory-page';
 void mountCustomerDirectory(page,{api,onClose(){
  history.pushState({},'',location.pathname);
  render();
  resumePendingLiveSync();
 }});
}
function restoreSalespersonDraftFields(form,saved){
 if(!saved)return;
 for(const name of ['order_no','business_name','shipping_mode','customer_info']){
  form.elements[name].value=saved[name]??'';
 }
 if(form.elements.order_total_usd&&saved.order_total_usd!=null){
  form.elements.order_total_usd.value=saved.order_total_usd;
 }
}

function orderMoneyInput(name,label,value,required=true,hint=''){
 return `<label class="wide order-money-field">${esc(label)}${required?' *':''}<input name="${name}" value="${esc(value??'')}" inputmode="decimal" pattern="(?:0|[1-9][0-9]*)(?:[.][0-9]+)?" maxlength="16" ${required?'required':''}>${hint?'<small>'+esc(hint)+'</small>':''}</label>`;
}

function salesOrderAmountField(order={},required=true,compact=false){
 const otherCurrency=order.shopify_order_currency&&order.shopify_order_currency!=='USD';
 const shopifyHint=otherCurrency?`Shopify 原金额为 ${order.shopify_order_total} ${order.shopify_order_currency}。`:'';
 const label=compact?'订单金额（美元）':'订单总金额（美元）';
 const hint=shopifyHint+(compact?'人民币 ÷ 6.7 换算美元':'请填写美元金额，人民币按 6.7 元兑 1 美元换算。');
 return orderMoneyInput('order_total_usd',label,order.order_total_usd,required,compact?'':hint)+
  (compact?'<small>'+esc(hint)+'</small>':'');
}

function orderFinancialRequest(id,action,fields={}){
 return api('/rest/v1/rpc/order_financials',{method:'POST',body:JSON.stringify({id,action,...fields}),signal:AbortSignal.timeout(15000)});
}

const ORDER_LIST_AMOUNT_START='2026-12-01';
const ORDER_LIST_AMOUNT_LABELS={order_total_usd:'订单总金额（美元）',freight_cost:'运费（人民币）'};

function filledOrderListAmount(field,amount){
 return `<span>${ORDER_LIST_AMOUNT_LABELS[field]}</span> <strong>${esc(amount)}</strong>`;
}

function equipmentSummary(entries=[]){
 if(entries.some(row=>!row.quantity||!row.watts))return '';
 return entries.map(({type,quantity,watts,model_label})=>[model_label||[type,watts&&`${watts} W`].filter(Boolean).join(' '),quantity&&`${quantity} 台`].filter(Boolean).join(' ')).filter(Boolean).join('、');
}

function equipmentSpecFields(models,spec={}){
 const options=models.map(model=>`<option value="${esc(model.id)}" ${spec.model===model.id?'selected':''}>${esc(model.label)}</option>`).join('');
 return `<div class="order-equipment-spec">
   <label>数量<sup aria-hidden="true">*</sup><input name="quantity" type="number" aria-required="true" min="1" max="1000000" step="1" value="${esc(spec.quantity??'')}"></label>
   <label>型号（W）<sup aria-hidden="true">*</sup><select name="model" aria-required="true"><option value="">${!spec.model&&spec.watts?`原 ${esc(spec.watts)}W，请选型号`:'请选择型号'}</option>${options}</select></label>
   <button type="button" class="secondary" data-remove-spec aria-label="删除这组">×</button>
 </div>`;
}

function mountShippingEquipment(fields,rows,models,onRemove){
 const editable=rows.filter(row=>!row.excluded);
 const choices=row=>row.requiredType?models.filter(model=>model.type===row.requiredType):models;
 if(!editable.length){fields.textContent='订单注明无需气泵／风机。';return ()=>[]}
 fields.innerHTML=editable.map(row=>`<section class="order-equipment-line" data-equipment-line>
  <strong>${esc(row.product_name||'产品')}${row.type?' · 包'+esc(row.type):''}</strong>
  ${row.type?'':`<label class="shipping-no-equipment"><input type="checkbox" data-no-equipment ${row.none?'checked':''}> 此产品无需气泵／风机</label>`}
  <div data-equipment-specs>${(row.specs.length?row.specs:[{}]).map(spec=>equipmentSpecFields(choices(row),spec)).join('')}</div>
  <button type="button" class="secondary" data-add-spec>添加一组</button>
 </section>`).join('');
 const controls=[...fields.querySelectorAll('[data-equipment-line]')].map((line,index)=>{
  const row=editable[index];
  const specs=line.querySelector('[data-equipment-specs]'), add=line.querySelector('[data-add-spec]'), none=line.querySelector('[data-no-equipment]');
  add.onclick=()=>{
   if(specs.childElementCount>=100)return;
   specs.insertAdjacentHTML('beforeend',equipmentSpecFields(choices(row)));
   specs.lastElementChild.querySelector('input').focus();
  };
  specs.onclick=event=>{
   const spec=event.target.closest('[data-remove-spec]')?.closest('.order-equipment-spec');
   if(spec){spec.remove();onRemove?.()}
  };
  if(none){
   none.onchange=()=>{
    specs.hidden=add.hidden=none.checked;
    for(const control of specs.querySelectorAll('input,select'))control.disabled=none.checked;
   };
   none.onchange();
  }
  return {key:row.key,specs,none};
 });
 return (requireEveryGroup=false)=>controls.map(({key,specs,none})=>({
  key,none:Boolean(none?.checked),specs:none?.checked?[]:[...specs.children].map(spec=>({
   quantity:spec.querySelector('[name=quantity]').value,model:spec.querySelector('[name=model]').value
  })).filter(spec=>requireEveryGroup||spec.quantity||spec.model)
 }));
}

const SHIPPING_FINANCIAL_START='2026-12-07';

function shippingOrderIncludesEquipment(order){
 const products=order.products?.length?order.products:[order];
 return products.some(product=>/^(?:包|含|包含)?(?:风机|气泵)$/.test(String(product?.blower??'').trim())) ||
  Boolean(order.equipment_summary?.some(spec=>spec.quantity||spec.model_label));
}

function shippingEquipmentNotice(order){
 return `<p class="shipping-equipment-notice" data-shipping-equipment-notice role="status" ${shippingOrderIncludesEquipment(order)?'':'hidden'}>发货提醒：此订单包含风机或气泵，请确认设备已安排发货。</p>`;
}

function shippingEquipmentTracking(order,batch=false){
 const shown=shippingOrderIncludesEquipment(order);
 return `<label class="shipping-equipment-tracking" ${shown?'':'hidden'}>风机／气泵单号（选填）<input name="${batch?'batch_blower_tracking_no':'blower_tracking_no'}" maxlength="120"
   value="${batch?'':esc(order.blower_tracking_no||'')}" ${shown?'':'disabled'}></label>`;
}

function isCostExemptOrder(order) {
  return order?.cost_exempt===true || /赔\s*偿\s*单/.test(order?.order_no);
}

function shippingFinancialSection(order){
 if(isCostExemptOrder(order))return '';
 return `<fieldset class="shipping-financials" data-shipping-financials hidden disabled>
  <h3>发货资料</h3>${orderMoneyInput('freight_cost','运费（人民币）','')}
  <h4>气泵／风机 *</h4><div data-equipment-fields></div><p role="status"></p>
 </fieldset>`;
}

function prepareShippingFinancials(form,order){
 if(isCostExemptOrder(order))return {sync(){},async read(){return null}};
 const panel=form.querySelector('[data-shipping-financials]'), input=form.elements.freight_cost;
 const status=panel.querySelector('[role=status]');
 const required=()=>[...form.querySelectorAll('[name=shipped_at],[name=batch_shipped_at]')]
  .some(date=>date.value>=SHIPPING_FINANCIAL_START);
 let loading,details;
 function syncEquipmentNotice(){
  const included=details
   ? details.rows.some(row=>!row.excluded && !row.none && (row.type || (panel.hidden && row.specs.length))) ||
      details.read().some(item=>item.specs.some(spec=>spec.model))
   : shippingOrderIncludesEquipment(order);
  form.querySelector('[data-shipping-equipment-notice]').hidden=!included;
  for(const label of form.querySelectorAll('.shipping-equipment-tracking')){
   label.hidden=!included;
   label.querySelector('input').disabled=!included;
  }
 }
 const ensure=()=>{
  if(!loading){
   input.disabled=true;
   status.textContent='正在读取发货资料…';
   loading=orderFinancialRequest(order.id,'shipping_form').then(result=>{
    input.value=result.freight_cost??'';
    details={version:result.version,rows:result.rows,
     read:mountShippingEquipment(panel.querySelector('[data-equipment-fields]'),result.rows,result.models,syncEquipmentNotice)};
    syncEquipmentNotice();
    status.textContent='';
   }).catch(error=>{
    loading=null;
    status.textContent=error.message||'读取发货资料失败，请重试。';
    throw error;
   }).finally(()=>{input.disabled=panel.hidden});
  }
  return loading;
 };
 const sync=()=>{
  panel.hidden=!required();
  panel.disabled=panel.hidden;
  input.required=!panel.hidden;
  input.disabled=panel.hidden||!details;
  if(details)syncEquipmentNotice();
  else void ensure().catch(()=>{});
 };
 form.addEventListener('change',event=>{
  if(event.target.matches('[name=shipped_at],[name=batch_shipped_at]'))sync();
  if(event.target.matches('[name=model],[data-no-equipment]'))syncEquipmentNotice();
 });
 sync();
 return {sync,async read(){
  if(!required())return null;
  await ensure();
  if(!input.value.trim()||!input.reportValidity())throw Error('请填写运费（人民币）');
  const items=details.read(true);
  if(items.some(item=>!item.none&&(!item.specs.length||item.specs.some(spec=>!spec.quantity||!spec.model)))){
   throw Error('请为每个产品选择气泵／风机型号并填写数量');
  }
  return {freight_cost:input.value,equipment:{version:details.version,items}};
 }};
}

async function openOrderEquipment(button,order){
 const dialog=$('#orderDialog');
 const activeUser=session?.user?.id;
 dialog.innerHTML='<form class="order-equipment-form"><button class="x" type="button" aria-label="关闭">×</button><h2>气泵／风机</h2><div data-equipment-fields></div><p role="status">正在读取…</p></form>';
 const form=dialog.querySelector('form');
 const status=form.querySelector('[role=status]');
 const fields=form.querySelector('[data-equipment-fields]');
 form.querySelector('.x').onclick=()=>dialog.close();
 dialog.showModal();
 try{
  const loaded=await orderFinancialRequest(order.id,'equipment');
  let version=loaded.version;
  if(!dialog.open||!form.isConnected)return;
  status.textContent='';
  const readItems=mountShippingEquipment(fields,loaded.rows,loaded.models,()=>void saveChanges());
  let committed=JSON.stringify(readItems());
  let pending;
  async function flushChanges(){
   while(form.isConnected&&dialog.open&&session?.user?.id===activeUser){
    const items=readItems();
    const signature=JSON.stringify(items);
    if(signature===committed){
     status.textContent='';
     return true;
    }
    if(!form.checkValidity()||items.some(item=>item.specs.some(spec=>!spec.quantity||!spec.model))){
     status.textContent='请为每组选择型号并填写数量。';
     return false;
    }
    status.textContent='正在保存…';
    try{
     const saved=await orderFinancialRequest(order.id,'save_equipment',{version,items});
     if(session?.user?.id!==activeUser)return false;
     version=saved.version;
     committed=signature;
     const current=orders.find(item=>item.id===order.id);
     if(current)current.equipment_summary=saved.summary;
     const summary=equipmentSummary(saved.summary);
     const renderedButton=button.isConnected?button:document.querySelector(`[data-order="${CSS.escape(String(order.id))}"] [data-order-equipment]`);
     if(renderedButton){
      renderedButton.textContent=summary||'气泵／风机';
      renderedButton.title=summary||'填写气泵／风机';
     }
    }catch(error){status.textContent=error.message||'保存失败，请重试。';return false}
   }
   return false;
  }
  function saveChanges(){
   if(!pending)pending=flushChanges().finally(()=>{pending=null});
   return pending;
  }
  async function closeEquipment(){
   const saved=await saveChanges();
   if(form.isConnected&&dialog.open&&(saved||confirm('还有修改未保存，确定关闭？')))dialog.close();
  }
  form.addEventListener('change',()=>void saveChanges());
  form.onsubmit=event=>{event.preventDefault();void saveChanges()};
  fields.onkeydown=event=>{
   if(event.key==='Enter'&&event.target.matches('input')){
    event.preventDefault();
    void saveChanges();
   }
  };
  const onCancel=event=>{event.preventDefault();void closeEquipment()};
  dialog.addEventListener('cancel',onCancel);
  dialog.addEventListener('close',()=>dialog.removeEventListener('cancel',onCancel),{once:true});
  form.querySelector('.x').onclick=closeEquipment;
 }catch(error){status.textContent=error.message||'读取失败，请重新打开。'}
}

function orderListAmountRow(order){
 if(order.deleted_at||isSupervisor()||profile?.role!=='business')return '';
 if(!isOrderSalesperson(order)&&!(order.current_step==='sales_supplement'&&order.shopify_order_id))return '';
 const created=new Date(order.created_at);
 const date=order.order_date?.slice(0,10)||(Number.isFinite(+created)?singaporeToday(created):'');
 if(date<ORDER_LIST_AMOUNT_START)return '';
 const amount=order.order_total_usd;
 return `<div class="order-list-amount">${amount!=null&&amount!==''?filledOrderListAmount('order_total_usd',amount):
  `<form data-fill-order-amount="order_total_usd">${salesOrderAmountField(order,true,true)}<button class="secondary" type="submit">保存</button></form>`}<p role="status"></p></div>`;
}

function bindFreightAutosave(form,input,save){
 const commit=()=>{
  if(!input.disabled&&!input.readOnly&&input.value.trim()&&input.reportValidity())void save();
 };
 input.onchange=commit;
 form.onsubmit=event=>{event.preventDefault();commit()};
}

function bindOrderListAmounts(){
 document.querySelectorAll('[data-fill-order-amount]').forEach(form=>{
  form.onclick=event=>event.stopPropagation();
  const field=form.dataset.fillOrderAmount;
  const input=form.elements[field],button=form.querySelector('button');
  async function save(){
   const id=form.closest('[data-order]').dataset.order;
   const row=form.parentElement;
   if(input.readOnly||button?.disabled)return;
   const status=row.querySelector('[role=status]');
   const activeUser=session?.user?.id;
   input.readOnly=true;
   if(button)button.disabled=true;
   status.textContent='';
   try{
    const result=await orderFinancialRequest(id,'fill_total',{[field]:input.value});
    if(session?.user?.id!==activeUser)return;
    const order=orders.find(item=>String(item.id)===id);
    if(order)order[field]=result[field];
    const renderedForm=form.isConnected?form:document.querySelector(`[data-order="${CSS.escape(id)}"] [data-fill-order-amount="${field}"]`);
    if(!renderedForm)return;
    renderedForm.parentElement.querySelector('[role=status]').textContent=result.already_saved?'已显示最新金额':'已保存';
    renderedForm.insertAdjacentHTML('beforebegin',filledOrderListAmount(field,result[field]));
    renderedForm.remove();
   }catch(error){status.textContent=error.message||'保存失败，请重试。'}
   finally{input.readOnly=false;if(button)button.disabled=false}
  }
  form.onsubmit=event=>{event.preventDefault();void save()};
 });
}

function lowOrderProfit(rate){
 return rate < 0.2-Number.EPSILON;
}

function orderProfitContent(rate){
 if(!Number.isFinite(rate))return '-';
 return `<strong class="${lowOrderProfit(rate)?'order-profit-low':''}">${(rate*100).toFixed(2)}%</strong>`;
}

async function openProfitAnalysis(pushRoute=true){
 if(!isSupervisor()){
  if(new URLSearchParams(location.search).get('profit-analysis')==='1')history.replaceState({},'',location.pathname);
  return;
 }
 const page=$('#app main');
 if(!page||page.classList.contains('profit-analysis-page'))return;
 if(pushRoute)history.pushState({},'',location.pathname+'?profit-analysis=1');
 page.className='profit-analysis-page';
 page.innerHTML=`<section class="profit-analysis">
   <div class="profit-analysis-header"><h1>利润分析</h1><button type="button" class="secondary" data-profit-close>← 返回订单中心</button></div>
   <p role="status">正在读取订单…</p><section class="profit-analysis-results"></section>
 </section>`;
 const results=page.querySelector('.profit-analysis-results');
 const status=page.querySelector('[role=status]');
 const isOpen=()=>page.isConnected&&page.classList.contains('profit-analysis-page')&&isSupervisor();
 const amount=value=>value==null?'没填':'¥'+esc(value);
 let lastSnapshot;
 page.querySelector('[data-profit-close]').onclick=()=>{
  history.pushState({},'',location.pathname);
  render();
  resumePendingLiveSync();
 };
 async function load(background=false){
  try{
   const {orders:rows}=await orderFinancialRequest(null,'profit_analysis');
   if(!isOpen())return;
   const snapshot=JSON.stringify(rows);
   if(snapshot===lastSnapshot && results.childElementCount===rows.length)return;
   results.innerHTML=rows.map(row=>`<article class="profit-order-card">
    <span class="order-no">${esc(row.order_no)}</span>
    <h3><button type="button" data-profit-order="${esc(row.id)}">${esc(row.product_name||row.order_no)}</button>${row.quantity!=null?` <small>× ${esc(row.quantity)}</small>`:''}</h3>
    <footer><span><small>采购成本</small>${amount(row.total_cost)}</span>
      <span><small>跟单运费</small>${amount(row.freight_cost)}</span>
      <span><small>利润率</small>${orderProfitContent(row.profit_rate)}</span></footer>
   </article>`).join('');
   lastSnapshot=snapshot;
   status.textContent=rows.length?'共 '+rows.length+' 笔订单，仅显示已填运费的订单。':'暂无符合条件且已填运费的订单。';
  }catch(error){
   if(!isOpen()||background)return;
   status.textContent=error.message||'订单读取失败。';
   results.innerHTML='<button type="button" class="secondary">重新加载</button>';
   results.querySelector('button').onclick=()=>void load();
  }
 }
 results.addEventListener('click',async event=>{
  const button=event.target.closest('[data-profit-order]');
  if(!button||button.disabled)return;
  button.disabled=true;
  try{
   const id=encodeURIComponent(button.dataset.profitOrder);
   const [order]=await api('/rest/v1/orders?id=eq.'+id+'&deleted_at=is.null&select=*');
   if(!isOpen())return;
   if(!order)throw Error('订单不存在或已删除');
   openOrderDetail(order,$('#detail'));
  }catch(error){
   if(isOpen())status.textContent=error.message||'订单详情读取失败。';
  }finally{
   button.disabled=false;
  }
 });
 await load();
 function scheduleRefresh(){
  setTimeout(async()=>{
   if(!isOpen())return;
   if(!document.hidden&&!workInProgress())await load(true);
   scheduleRefresh();
  },30000);
 }
 if(isOpen())scheduleRefresh();
}

function mountEquipmentTrackingEditor(detail,order){
 const form=detail.querySelector('[data-equipment-tracking-editor]');
 if(!form)return;
 const edit=detail.querySelector('[data-edit-equipment-tracking]');
 const display=detail.querySelector('[data-equipment-tracking-value]');
 const input=form.elements.blower_tracking_no, status=form.querySelector('[role=status]');
 const save=form.querySelector('button[type=submit]'), cancel=form.querySelector('[data-cancel-equipment-tracking]');
 const setEditing=editing=>{
  form.hidden=!editing;
  display.hidden=edit.hidden=editing;
  status.textContent='';
  if(editing){
   input.value=order.blower_tracking_no||'';
   input.focus();
  }else edit.focus();
 };
 edit.onclick=()=>setEditing(true);
 cancel.onclick=()=>setEditing(false);
 form.onsubmit=async event=>{
  event.preventDefault();
  if(save.disabled)return;
  input.readOnly=save.disabled=cancel.disabled=true;
  status.textContent='';
  try{
   const id=encodeURIComponent(String(order.id));
   const [saved]=await api('/rest/v1/orders?id=eq.'+id+'&deleted_at=is.null&select=id,blower_tracking_no',{
    method:'PATCH',body:JSON.stringify({blower_tracking_no:input.value.trim()||null,updated_at:new Date().toISOString()})
   });
   if(!saved)throw Error('订单不存在或已删除');
   order.blower_tracking_no=saved.blower_tracking_no;
   const current=orders.find(item=>item.id===order.id);
   if(current)current.blower_tracking_no=saved.blower_tracking_no;
   display.textContent=saved.blower_tracking_no||'未填写';
   if(form.isConnected)setEditing(false);
  }catch(error){
   status.textContent=error.message||'保存失败，请重试。';
  }finally{
   input.readOnly=save.disabled=cancel.disabled=false;
  }
 };
}

async function mountOrderFinancials(dialog,order){
 const detail=dialog.querySelector('.detail');
 if(!detail||order.deleted_at)return;
 mountEquipmentTrackingEditor(detail,order);
 if(isCostExemptOrder(order)&&(isSupervisor()||profile?.role==='follower'))return;
 if(isSupervisor()){
  try{
   const {profit_rate}=await orderFinancialRequest(order.id,'profit');
   if(profit_rate==null||!dialog.open||!detail.isConnected)return;
   const row=document.createElement('dl');
   row.className='order-financial-row';
   row.innerHTML='<dt>订单利润率</dt><dd></dd>';
   const value=row.querySelector('dd');
   value.textContent=(profit_rate*100).toFixed(2)+'%';
   value.classList.toggle('order-profit-low',lowOrderProfit(profit_rate));
   detail.append(row);
  }catch(error){console.warn('读取订单利润率失败',error.message)}
  return;
 }
 const freight=profile?.role==='follower';
 if(freight&&!order.shipped_at)return;
 if(!freight&&!isOrderSalesperson(order))return;
 const field=freight?'freight_cost':'order_total_usd';
 const form=document.createElement('form');
 form.className='order-financial-row';
 form.innerHTML=(freight?orderMoneyInput(field,'运费（人民币）',null):salesOrderAmountField(order))+
  (freight?'':'<button type="submit" class="secondary">保存</button>')+'<p role="status"></p>';
 const button=form.querySelector('button'),input=form.elements[field],status=form.querySelector('[role=status]');
 detail.append(form);
 if(freight){
  if(order.equipment_available||order.equipment_summary?.length){
   const equipmentButton=document.createElement('button');
   equipmentButton.type='button';
   equipmentButton.className='secondary';
   equipmentButton.textContent=equipmentSummary(order.equipment_summary)||'气泵／风机';
   equipmentButton.onclick=()=>openOrderEquipment(equipmentButton,order);
   status.before(equipmentButton);
  }
  input.disabled=true;
  try{
   const result=await orderFinancialRequest(order.id,'freight');
   input.value=result[field]??'';
   input.disabled=false;
  }catch(error){
   status.textContent=error.message||'运费加载失败，请重新打开订单。';
   return;
  }
 }
 async function save(){
  if(input.readOnly||button?.disabled)return;
  input.readOnly=true;
  if(button)button.disabled=true;
  status.textContent='';
  try{
   const result=await orderFinancialRequest(order.id,freight?'save_freight':'save_total',{[field]:input.value});
   input.value=result[field];
   order[field]=result[field];
   const listRow=document.querySelector(`[data-order="${CSS.escape(String(order.id))}"] .order-list-amount`);
   if(listRow){
    listRow.innerHTML=filledOrderListAmount(field,result[field]);
   }
   status.textContent='已保存';
  }catch(error){status.textContent=error.message||'保存失败，请重试。'}
  finally{input.readOnly=false;if(button)button.disabled=false}
 }
 if(freight)bindFreightAutosave(form,input,save);
 else form.onsubmit=event=>{event.preventDefault();void save()};
}
function reportProductPreviewFailure(image){
 const message=document.createElement('span');
 message.className='product-preview-error';
 message.textContent='图片加载失败';
 if(image.src){
  const link=document.createElement('a');
  link.href=image.src;link.target='_blank';link.rel='noopener noreferrer';link.textContent='打开原图';
  message.append(' · ',link);
 }
 image.replaceWith(message);
}
async function appendUploadedProductPreview(gallery,path){
 const image=document.createElement('img');
 image.width=84;image.alt='产品图片';image.loading='lazy';
 image.addEventListener('error',()=>reportProductPreviewFailure(image),{once:true});
 gallery.append(image);
 try{
  const url=await signedOrderProductImage(path);
  if(gallery.isConnected)image.src=url;
 }catch{
  if(gallery.isConnected)reportProductPreviewFailure(image);
 }
}
async function paintOrderProductImages(container,order){
 const galleries=container.querySelectorAll('[data-order-product-images]');
 await Promise.all([...galleries].flatMap(gallery=>{
  for(const image of gallery.querySelectorAll('img')){
   if(image.complete&&!image.naturalWidth)reportProductPreviewFailure(image);
   else image.addEventListener('error',()=>reportProductPreviewFailure(image),{once:true});
  }
  const paths=order.products?.[Number(gallery.dataset.orderProductImages)]?.image_paths||[];
  return [...new Set(paths)].map(path=>appendUploadedProductPreview(gallery,path));
 }));
}
function openSalespersonSupplement(o,detailDialog){const d=$('#orderDialog'),issued=o.current_step!=='follower_create',heading=issued?'修改/补充信息':'下单详情',custom=o.salesperson_shared===true&&!o.shopify_order_id,shipping=String(o.shipping_mode||''),blower={风机:'包风机',气泵:'包气泵'}[o.blower]||(['包风机','包气泵','不包风机','不包气泵'].includes(o.blower)?o.blower:''),shippingChoices=[['domestic_sea','海运'],['domestic_express','快递'],['other','其他']],extra={air_freight:'国内空运',domestic_sea_port:'国内海运到港',overseas_warehouse:'海外仓'};if(shipping&&!shippingChoices.some(([value])=>value===shipping))shippingChoices.push([shipping,extra[shipping]||shipping]);d.innerHTML=`<form id="salespersonSupplementForm"><button class="x" type="button">×</button><p class="kicker">SALES ORDER</p><h2>${heading}</h2><div class="grid"><label>${custom?'自定义订单号':'后台订单号'} *<input name="order_no" required value="${esc(o.order_no||'')}">${custom?'<small class="order-no-hint">不能是纯数字，也不能是纯 # 加数字</small>':''}</label><label>产品名称 *<input name="product_name" required value="${esc(o.product_name||'')}"><span class="product-name-reminder" hidden></span></label><label>数量 *<input name="quantity" type="number" min="1" required value="${o.quantity??''}"></label><label>尺寸<input name="size" value="${esc(o.size||'')}"></label><label>负责业务员 *<select name="business_name" required><option value="" ${o.business_name?'':'selected'}>请选择</option><option ${o.business_name==='Ella'?'selected':''}>Ella</option><option ${o.business_name==='Sherry'?'selected':''}>Sherry</option><option ${o.business_name==='Demi'?'selected':''}>Demi</option><option ${o.business_name==='Rayna'?'selected':''}>Rayna</option></select></label><label>运输方式 *<select name="shipping_mode" required><option value="" ${shippingChoices.some(([value])=>value===shipping)?'':'selected'}>请选择</option>${shippingChoices.map(([value,label])=>`<option value="${esc(value)}" ${shipping===value?'selected':''}>${esc(label)}</option>`).join('')}</select></label><label>风机 / 气泵 *<select name="blower" required><option value="" ${blower?'':'selected'}>请选择</option>${['包风机','包气泵','不包风机','不包气泵'].map(option=>`<option ${blower===option?'selected':''}>${option}</option>`).join('')}</select></label><label class="wide">客户地址和联系信息 *<textarea name="customer_info" required>${esc(o.customer_info||'')}</textarea><small class="customer-info-hint">必须包含地址、邮箱和电话</small><span class="customer-info-reminder" hidden></span></label><label class="wide">订单备注 *<textarea name="abnormal_note" required>${esc(o.abnormal_note||o.requirements||'')}</textarea></label><div class="wide shopify-product-images"><span>产品图片</span><div class="q-shopify-images"></div><label class="shopify-image-upload">添加图片（已有图片时可选）<input name="extra_images" type="file" accept="image/*" multiple></label></div>${salesOrderAmountField(o,false)}</div><p class="error"></p><button class="primary" type="submit">保存</button></form>`;d.showModal();if(typeof mountSalesOrderLines!=='function')mountSalespersonProductImages(d.querySelector('form'),o);d.querySelector('.x').onclick=()=>d.close();const form=d.querySelector('form');bindCustomerInfoRule(form);const refreshProductName=bindProductNameRule(form);if(typeof mountSalesOrderLines==='function')mountSalesOrderLines(form,o);form.onsubmit=async e=>{e.preventDefault();const submit=form.querySelector('button.primary');submit.disabled=true;form.querySelector('.error').textContent='';try{if(form.readOrderProducts){form.inert=true;const payload=Object.fromEntries(new FormData(form));const gap=payload.customer_info?customerInfoReminder(payload.customer_info):'';if(gap)throw Error(gap);payload.products=await form.readOrderProducts(o.id);await api('/rest/v1/rpc/salesperson_supplement',{method:'POST',body:JSON.stringify({id:o.id,...payload})});d.close();detailDialog?.close();notificationFresh=false;await refresh();return};await form.salespersonImageEdits?.();const customerGap=customerInfoReminder(form.elements.customer_info.value);if(customerGap)throw Error(customerGap);const nameGap=refreshProductName();if(nameGap)throw Error(nameGap);for(const file of form.querySelector('input[type=file]').files)await uploadShopifyProductImage(o.id,file);const payload=Object.fromEntries([...new FormData(form)].filter(([,value])=>!(value instanceof File)));delete payload.extra_images;await api('/rest/v1/rpc/salesperson_supplement',{method:'POST',body:JSON.stringify({id:o.id,...payload})});d.close();detailDialog?.close();notificationFresh=false;await refresh()}catch(x){form.querySelector('.error').textContent=x.message;submit.disabled=false}finally{form.inert=false}}}
document.addEventListener('click',()=>{const panel=$('#notificationPanel'),bell=$('#notificationBell');if(panel&&!panel.hidden){panel.hidden=true;bell?.setAttribute('aria-expanded','false')}});
async function openSalespersonOrder(saved=null){
 const d=$('#orderDialog'),selected=salespersonChoice();
 let draftId=saved?.id||'';
 d.innerHTML=`<form id="salespersonOrderForm"><button class="x" type="button">×</button><p class="kicker">SALES ORDER</p><h2>新建下单</h2><div class="grid"><label>自定义订单号 *<input name="order_no" required><small class="order-no-hint">不能是纯数字，也不能是纯 # 加数字</small><span class="order-no-reminder" hidden></span></label><label>产品名称 *<input name="product_name" required><span class="product-name-reminder" hidden></span></label><label>数量 *<input name="quantity" type="number" min="1" required></label><label>尺寸<input name="size"></label><label>负责业务员 *<select name="business_name" required><option value="" ${selected?'':'selected'}>请选择</option><option ${selected==='Ella'?'selected':''}>Ella</option><option ${selected==='Sherry'?'selected':''}>Sherry</option><option ${selected==='Demi'?'selected':''}>Demi</option><option ${selected==='Rayna'?'selected':''}>Rayna</option></select></label><label>运输方式 *<select name="shipping_mode" required><option value="" selected>请选择</option><option value="domestic_sea">海运</option><option value="domestic_express">快递</option><option value="other">其他</option></select></label><label>风机 / 气泵 *<select name="blower" required><option value="" selected>请选择</option>${['包风机','包气泵','不包风机','不包气泵'].map(option=>`<option>${option}</option>`).join('')}</select></label><label class="wide">客户地址和联系信息 *<textarea name="customer_info" required></textarea><small class="customer-info-hint">必须包含地址、邮箱和电话</small><span class="customer-info-reminder" hidden></span></label><label class="wide">订单备注 *<textarea name="abnormal_note" required></textarea></label><div class="wide shopify-product-images"><span>产品图片</span><div class="q-shopify-images"></div><label class="shopify-image-upload">添加图片（已有图片时可选）<input name="extra_images" type="file" accept="image/*" multiple></label></div>${salesOrderAmountField()}</div><p class="error" role="alert"></p><div class="salesperson-draft-actions"><button type="button" class="secondary" data-save-draft>保存草稿</button><button class="primary" type="submit" disabled>下单</button></div><p data-draft-status role="status"></p></form>`;if(!d.open)d.showModal();
 const form=d.querySelector('form');
 restoreSalespersonDraftFields(form,saved);
 const orderNoInput=form.elements.order_no,orderNoReminder=form.querySelector('.order-no-reminder');
 const remindOrderNo=()=>{
  const bad=/^\d+$/.test(orderNoInput.value.trim().replace(/^#/,''));
  orderNoReminder.hidden=!bad;
  orderNoReminder.textContent=bad?'自定义订单号不能是纯数字，也不能是纯 # 加数字':'';
  orderNoInput.setAttribute('aria-invalid',bad?'true':'false');
  return bad;
 };
 orderNoInput.addEventListener('input',remindOrderNo);
 remindOrderNo();
 bindCustomerInfoRule(form);
 mountSalesOrderLines(form,saved,{draftUploads:true});
 async function orderId(){
  if(!draftId)draftId=(await salespersonDraftRequest('draft')).id;
  return draftId;
 }
 bindSalespersonDraftForm(form,{saved,orderId,async place(payload,draftUpdatedAt){
  if(remindOrderNo())throw Error('自定义订单号不能是纯数字，也不能是纯 # 加数字');
  const gap=customerInfoReminder(payload.customer_info);
  if(gap)throw Error(gap);
  const id=await orderId();
  const products=await form.readOrderProducts(id);
  await salespersonDraftRequest('place',{...payload,id,products,draft_updated_at:draftUpdatedAt});
  d.close();
  await refresh();
 }});
}
function followerFactoryChoices(){return [...new Set([...partners.filter(p=>p.kind==='factory'&&p.active!==false).map(p=>String(p.name||'').trim()).filter(Boolean),'库存','海外仓'])]}
function productFactoryFields(order,factories){
 const multi=order.products.some(product=>product.factory_name);
 const field=(name,required)=>{
  const manual=Boolean(name&&!factories.includes(name));
  return `<label>工厂<select data-product-factory ${required?'required':''}><option value="">请选择工厂</option>${factories.map(factory=>`<option value="${esc(factory)}" ${factory===name?'selected':''}>${esc(factory)}</option>`).join('')}<option value="__manual_factory__" ${manual?'selected':''}>其他（手动输入）</option></select></label><label class="factory-manual-field" ${manual?'':'hidden'}>工厂名称<input data-product-factory-manual maxlength="120" value="${esc(manual?name:'')}" ${manual?(required?'required':''):'disabled'}></label>`;
 };
 return `<div class="product-factory-assignments"><div class="product-factory-bulk" data-bulk-factory>${field('',false)}<button type="button" data-apply-factory>全部设为同一工厂</button></div>${order.products.map((product,index)=>`<div class="product-factory-line" data-factory-line><b>${index+1}. ${esc(product.product_name||'产品')}</b>${field(product.factory_name||(multi?'':order.factory_name)||'',true)}</div>`).join('')}</div><p class="error" role="alert"></p>`;
}
function bindProductFactoryAssignment(form,order,detailDialog,continueToCreate){
 const manualValue='__manual_factory__';
 const error=form.querySelector('.error');
 const submit=form.querySelector('button.primary');
 const choices=[...form.querySelectorAll('[data-factory-line]')];
 const bulk=form.querySelector('[data-bulk-factory]');
 function bindChoice(container,required){
  const select=container.querySelector('[data-product-factory]'),input=container.querySelector('[data-product-factory-manual]');
  const update=()=>{
   const manual=select.value===manualValue;
   input.closest('label').hidden=input.disabled=!manual;
   input.required=manual&&required;
  };
  select.addEventListener('change',update);
  return {select,input,update,read(){
   return select.value===manualValue?{factory_name:input.value.trim(),manual_factory:true}:{factory_name:select.value};
  }};
 }
 const rows=choices.map(row=>bindChoice(row,true));
 const all=bindChoice(bulk,false);
 bulk.querySelector('[data-apply-factory]').onclick=()=>{
  const selected=all.read();
  if(!selected.factory_name){error.textContent='请选择或填写要批量设置的工厂';return}
  error.textContent='';
  for(const row of rows){
   row.select.value=all.select.value;
   row.input.value=selected.manual_factory?selected.factory_name:'';
   row.update();
  }
 };
 form.onsubmit=async event=>{
  event.preventDefault();
  if(submit.disabled)return;
  const product_factories=rows.map(row=>row.read());
  if(product_factories.some(row=>!row.factory_name)){error.textContent='请为每个产品选择工厂';return}
  submit.disabled=true;
  error.textContent='';
  try{
   const saved=await api('/rest/v1/rpc/shopify_order_handoff',{
    method:'POST',body:JSON.stringify({action:'assign_factory',id:order.id,product_factories,expected_order_updated_at:order.updated_at||''})
   });
   const fields={factory_name:saved.factory_name,products:saved.products};
   Object.assign(order,fields);
   const cached=orders.find(row=>row.id===order.id);
   if(cached&&cached!==order)Object.assign(cached,fields);
   form.closest('dialog')?.close();
   detailDialog?.close();
   await refresh();
   if(continueToCreate)openShopifyCreate(orders.find(row=>row.id===order.id)||order);
  }catch(caught){error.textContent=caught.message||'保存工厂失败';submit.disabled=false}
 };
}
function bindOrderFactoryFields(form){
 const main=form.elements.factory_name;
 if(!main?.readOnly)bindManualFactorySuggestion(main);
 const toggle=form.querySelector('[data-extra-factory-toggle]');
 if(!toggle)return;
 const label=form.querySelector('.factory-manual-field');
 const input=label.querySelector('input');
 toggle.addEventListener('change',()=>{
  label.hidden=input.disabled=!toggle.checked;
  input.required=toggle.checked;
  if(toggle.checked)input.focus();
 });
}
function followerFactoryFields(o){if(o.products?.length>1)return productFactoryFields(o,followerFactoryChoices());const factories=followerFactoryChoices(),current=String(o.factory_name||'').trim(),manual=Boolean(current&&!factories.includes(current));return `<p class="form-note">主管和跟单均可选择并保存工厂。保存后可创建订单。</p><div class="grid"><label class="wide">工厂 *<select name="factory_name" required><option value="" disabled ${current?'':'selected'}>请选择工厂</option>${factories.map(name=>`<option value="${esc(name)}" ${name===current?'selected':''}>${esc(name)}</option>`).join('')}<option value="__manual_factory__" ${manual?'selected':''}>其他（手动输入）</option></select></label><label class="wide factory-manual-field" ${manual?'':'hidden'}>工厂名称 *<input name="manual_factory_name" maxlength="120" value="${esc(manual?current:'')}" ${manual?'required':'disabled'}></label></div><p class="error" role="alert"></p>`}
function followerFactoryAssignHtml(o){return `<form id="followerFactoryForm" class="follower-factory-assign"><p class="kicker">FACTORY</p><h3>选择工厂</h3>${followerFactoryFields(o)}<div class="actions"><button class="primary" type="submit">保存工厂</button></div></form>`}
function bindFollowerFactoryAssign(form,o,detailDialog,continueToCreate=false){if(!form)return;if(o.products?.length>1)return bindProductFactoryAssignment(form,o,detailDialog,continueToCreate);const choice=form.querySelector('[name="factory_name"]'),input=form.querySelector('[name="manual_factory_name"]');if(input)choice?.addEventListener?.('change',()=>{const manual=choice.value==='__manual_factory__';input.closest('label').hidden=input.disabled=!manual;input.required=manual;if(manual)input.focus()});form.onsubmit=async e=>{e.preventDefault();const submit=form.querySelector('button.primary');if(!submit||submit.disabled)return;submit.disabled=true;const error=form.querySelector('.error');if(error)error.textContent='';try{const data=new FormData(form),choice=data.get('factory_name'),manual=choice==='__manual_factory__',factory_name=String(manual?data.get('manual_factory_name')||'':choice||'').trim();if(!factory_name)throw Error(manual?'请输入工厂名称':'请选择工厂');const saved=await api('/rest/v1/rpc/shopify_order_handoff',{method:'POST',body:JSON.stringify({action:'assign_factory',id:o.id,factory_name,...(manual?{manual_factory:true}:{})})});o.factory_name=saved?.factory_name||factory_name;const cached=orders.find(row=>row.id===o.id);if(cached&&cached!==o)cached.factory_name=o.factory_name;form.closest?.('dialog')?.close();detailDialog?.close();await refresh();if(continueToCreate)openShopifyCreate(orders.find(row=>row.id===o.id)||o)}catch(x){if(error)error.textContent=x.message||'保存工厂失败';submit.disabled=false}}}
function openFollowerFactoryAssign(o,detailDialog,continueToCreate=false){const d=$('#orderDialog');d.innerHTML=`<form id="followerFactoryForm"><button class="x" type="button">×</button><p class="kicker">FACTORY</p><h2>选择工厂</h2>${followerFactoryFields(o)}<button class="primary" type="submit">保存工厂</button></form>`;d.showModal();d.querySelector('.x').onclick=()=>d.close();bindFollowerFactoryAssign(d.querySelector('#followerFactoryForm'),o,detailDialog,continueToCreate)}
async function openShopifyPlace(o,detailDialog){
 const loaded=await loadSalespersonDraftDialog('get_draft',{id:o.id});
 if(!loaded)return;
 const {order,draft:saved}=loaded.result;
 o=order;
 const d=$('#orderDialog'),shipping=['domestic_sea','domestic_express','other'].includes(o.shipping_mode)?o.shipping_mode:'',blower={风机:'包风机',气泵:'包气泵'}[o.blower]||(['包风机','包气泵','不包风机','不包气泵'].includes(o.blower)?o.blower:'');d.innerHTML=`<form id="shopifyPlaceForm"><button class="x" type="button">×</button><p class="kicker">SHOPIFY</p><h2>待业务员认领下单</h2><div class="grid"><label>后台订单号 *<input name="order_no" required value="${esc(o.order_no||'')}"></label><label>产品名称 *<input name="product_name" required value="${esc(o.product_name||'')}"><span class="product-name-reminder" hidden></span></label><label>数量 *<input name="quantity" type="number" min="1" required value="${o.quantity??''}"></label><label>尺寸<input name="size" value="${esc(o.size||'')}"></label><label>负责业务员 *<select name="business_name" required><option value="" ${o.business_name?'':'selected'}>请选择</option><option ${o.business_name==='Ella'?'selected':''}>Ella</option><option ${o.business_name==='Sherry'?'selected':''}>Sherry</option><option ${o.business_name==='Demi'?'selected':''}>Demi</option><option ${o.business_name==='Rayna'?'selected':''}>Rayna</option></select></label><label>运输方式 *<select name="shipping_mode" required><option value="" ${shipping?'':'selected'}>请选择</option><option value="domestic_sea" ${shipping==='domestic_sea'?'selected':''}>海运</option><option value="domestic_express" ${shipping==='domestic_express'?'selected':''}>快递</option><option value="other" ${shipping==='other'?'selected':''}>其他</option></select></label><label>风机 / 气泵 *<select name="blower" required><option value="" ${blower?'':'selected'}>请选择</option>${['包风机','包气泵','不包风机','不包气泵'].map(option=>`<option ${blower===option?'selected':''}>${option}</option>`).join('')}</select></label><label class="wide">客户地址和联系信息 *<textarea name="customer_info" required>${esc(o.customer_info||'')}</textarea><small class="customer-info-hint">必须包含地址、邮箱和电话</small><span class="customer-info-reminder" hidden></span></label><label class="wide">订单备注 *<textarea name="abnormal_note" required>${esc(o.abnormal_note||o.requirements||'')}</textarea></label><div class="wide shopify-product-images"><span>产品图片</span><div class="q-shopify-images"></div><label class="shopify-image-upload">添加图片（已有图片时可选）<input name="extra_images" type="file" accept="image/*" multiple></label></div>${salesOrderAmountField(o)}</div><p class="error" role="alert"></p><div class="salesperson-draft-actions"><button type="button" class="secondary" data-save-draft>保存草稿</button><button class="primary" type="submit" disabled>下单</button></div><p data-draft-status role="status"></p></form>`;if(!d.open)d.showModal();
 const form=d.querySelector('form');
 restoreSalespersonDraftFields(form,saved);
 bindCustomerInfoRule(form);
 mountSalesOrderLines(form,saved?{...o,products:saved.products}:o,{draftUploads:true});
 bindSalespersonDraftForm(form,{saved,orderId:()=>o.id,async place(payload,draftUpdatedAt){
  const gap=payload.customer_info?customerInfoReminder(payload.customer_info):'';
  if(gap)throw Error(gap);
  const products=await form.readOrderProducts(o.id);
  await api('/rest/v1/rpc/shopify_order_handoff',{
   method:'POST',
   body:JSON.stringify({...payload,action:'place',id:o.id,products,draft_updated_at:draftUpdatedAt}),
   signal:AbortSignal.timeout(30_000)
  });
  d.close();
  detailDialog?.close();
  notificationFresh=false;
  await refresh();
 }});
}
function openShopifyCreate(o,detailDialog){if(o&&o.current_step==='follower_create'&&!followerFactorySaved(o)){if(!isSupervisor())alert(FOLLOWER_FACTORY_REQUIRED);return}const d=$('#orderDialog');d.innerHTML=orderForm(true,true);d.showModal();const form=d.querySelector('form');form.querySelector('h2').textContent='创建订单';form.querySelector('button.primary').textContent='创建订单';const prefill={...o,blower:{风机:'包风机',气泵:'包气泵'}[o.blower]||o.blower,shipping_mode:o.shipping_mode==='other'?'':(o.shipping_mode||''),requirements:o.requirements||o.abnormal_note||''};Object.keys(prefill).forEach(k=>{const el=form.elements[k];if(!el||prefill[k]==null||el.type==='checkbox'||el.type==='file')return;el.value=typeof prefill[k]==='boolean'?String(prefill[k]):prefill[k]});if(!o.products?.length && form.elements.blower.value)form.elements.blower.disabled=true;if(form.elements.order_date){form.elements.order_date.value=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());form.elements.order_date.readOnly=true;form.elements.order_date.title='后台下单时间以跟单点击创建订单的北京时间为准';}if(form.elements.factory_name){const input=form.elements.factory_name;input.value=String(o.factory_name||'').trim();input.readOnly=true;input.title='通过更换工厂保存后生效';if(canFollowOrders()){const change=document.createElement('button');change.type='button';change.className='secondary';change.id='changeFollowerFactory';change.textContent='更换工厂';change.addEventListener('click',()=>{d.close();openFollowerFactoryAssign(o,detailDialog,true)});input.parentElement?.append(change);if(isSupervisor()&&o.shopify_order_id){const remove=document.createElement('button');remove.type='button';remove.className='danger';remove.id='deleteOrder';remove.textContent='移入回收站';form.querySelector('button.primary')?.before(remove);remove.onclick=()=>deleteOrderFromDialog(d,o,detailDialog)}}}bindOrderFactoryFields(form);if(o.products?.some(product=>product.factory_name)){const extra=form.querySelector('.extra-factories');if(extra){extra.hidden=true;for(const field of extra.querySelectorAll('input,select'))field.disabled=true}}bindCustomerInfoRule(form);if(!o.products?.length && o.workmanship)form.querySelector('.grid').insertAdjacentHTML('beforebegin',productRowsHtml(o));if(o.products?.length){const summary=document.createElement('div');summary.innerHTML=productRowsHtml(o);form.querySelector('.grid')?.before(summary);void paintOrderProductImages(summary,o);for(const name of ['product_name','size','quantity','blower']){const field=form.elements[name];if(field){field.required=false;field.closest('label').hidden=true}}}const images=document.createElement('div');images.className='wide q-shopify-images';form.querySelector('.grid')?.prepend(images);if(!o.products?.length){appendShopifyImages(images,o.shopify_image_urls);void showUploadedProductImages(images,o.id);}d.querySelector('.x').onclick=()=>d.close();bindCustomerCheck(form,o.id);bindDestinationRisk(form,prefill);form.onsubmit=async e=>{e.preventDefault();let f=new FormData(form),payload=Object.fromEntries(f),extraFactories=f.getAll('extra_factory').map(x=>String(x).trim()).filter(Boolean);delete payload.extra_factory;payload.factory_name=String(o.factory_name||'').trim();const factoryNames=[...new Set([String(payload.factory_name||'').trim(),...extraFactories].filter(Boolean))];if(!payload.factory_name&&factoryNames.length)payload.factory_name=factoryNames[0];payload.quantity=Number(payload.quantity);payload.needs_rendering=payload.needs_rendering==='true';if(!applyDestinationRisk(form,payload,prefill))return;if(dutyPrepaymentReady){payload.duty_prepaid=payload.duty_prepaid==='true';payload.duty_prepaid_note=String(payload.duty_prepaid_note||'').trim()||null}else{delete payload.duty_prepaid;delete payload.duty_prepaid_note}if(shipmentFeatureReady)payload.split_shipping=payload.split_shipping==='true';else delete payload.split_shipping;['shipping_mode','sea_region','overseas_method'].forEach(k=>{if(!payload[k])payload[k]=null});let step=firstStep(payload),initialStart=new Date(payload.order_date+'T00:00:00');payload.current_step=step.key;payload.step_started_at=initialStart.toISOString();payload.step_deadline=deadline(step.days,initialStart);payload.factory_names=factoryNames;const submit=form.querySelector('button.primary');submit.disabled=true;form.querySelector('.error').textContent='';try{const customerGap=customerInfoReminder(payload.customer_info);if(customerGap)throw Error(customerGap);const created=await api('/rest/v1/rpc/shopify_order_handoff',{method:'POST',body:JSON.stringify({action:'create',id:o.id,...payload})});d.close();detailDialog?.close();showOrderStatusAfterChange(created.current_step==='business_placed'?'business_placed':'active');await refresh()}catch(x){form.querySelector('.error').textContent=x.message;submit.disabled=false}}}
function detailHtml(o){if(canReviewFactorySelection(o))return factorySelectionReviewHtml(o);const follower=profile.role==='follower',supervisor=profile?.email?.toLowerCase()==='505863160@qq.com',flow=flowFor(o),pos=Math.max(0,flow.indexOf(stableStepKey(o.current_step))),canRollback=follower&&pos>0&&!o.rollback_used&&!o.deleted_at,handoff=!o.deleted_at&&(o.current_step==='sales_supplement'||o.current_step==='follower_create');return `<div class="detail"><button class="x" type="button">×</button><div class="detail-title"><div><p class="kicker">${esc(o.order_no)}</p><h2>${esc(o.product_name)} × ${orderQuantityLabel(o)}</h2>${follower&&o.factory_order_no?`<p class="factory-order-number">工厂单号 ${esc(o.factory_order_no)}</p>`:''}${o.shipping_mode?`<p><strong>运输方式：</strong>${esc(salespersonShippingLabel(o.shipping_mode))}</p>`:''}${returningCustomerHtml(o)}</div>${o.deleted_at?'<span class="recycle-badge">回收站</span>':badge(o)}</div>${typeof productRowsHtml==='function'?productRowsHtml(o):''}<section class="stage-history"><div class="stage-history-head"><div><h3>步骤时间线</h3><span>同时监控当前步骤与全程累计进度</span></div><div class="timeline-alert-summary">${badge(o)}</div></div><div id="orderTimeline" class="timeline-list"><p>正在加载步骤记录...</p></div></section>${factoryProductionHtml(o)}${batchShippingHtml(o)}<section class="abnormal-note-box"><div><p class="kicker">ORDER NOTE</p><h3>订单备注</h3><p>${esc(o.abnormal_note||'暂未填写')}</p></div>${follower&&!o.deleted_at&&!handoff?`<button id="editAbnormalNote">${o.abnormal_note?'修改备注':'填写备注'}</button>`:''}</section><dl><div><dt>当前步骤</dt><dd>${STEP_LABELS[o.current_step]}</dd></div><div><dt>当前步骤截止</dt><dd>${o.step_deadline?new Date(o.step_deadline).toLocaleString('zh-CN'):'无'}</dd></div><div><dt>累计计划截止</dt><dd>${handoff||o.current_step==='business_placed'?'尚未开始':overallDeadline(o)?new Date(overallDeadline(o)).toLocaleString('zh-CN'):'已完成'}</dd></div>${o.deleted_at?`<div><dt>${o.shopify_fully_refunded_at?'删除原因':'删除账号'}</dt><dd>${esc(o.shopify_fully_refunded_at?'Shopify 全额退款':o.deleted_by_email||'历史记录（未记录）')}</dd></div><div><dt>删除时间</dt><dd>${new Date(o.deleted_at).toLocaleString('zh-CN')}</dd></div>`:''}<div><dt>尺寸</dt><dd>${esc(o.size)}</dd></div><div><dt>客户信息</dt><dd>${esc(o.customer_info)}${pendingAddressSlot(o)}</dd></div><div><dt>工厂</dt><dd>${esc(factoryDisplay(o))}</dd></div><div><dt>货代</dt><dd>${esc(o.forwarder_name||'-')}</dd></div>${!o.products?.length&&o.blower?`<div><dt>风机 / 气泵</dt><dd>${esc(salespersonBlowerLabel(o.blower))}</dd></div>`:''}${(o.blower_tracking_no||shippingOrderIncludesEquipment(o))?`<div class="equipment-tracking-detail"><dt>风机／气泵单号</dt><dd><span data-equipment-tracking-value>${esc(o.blower_tracking_no||'未填写')}</span>${follower&&!o.deleted_at&&!handoff?`<button type="button" class="secondary" data-edit-equipment-tracking>编辑</button><form class="equipment-tracking-editor" data-equipment-tracking-editor hidden><input name="blower_tracking_no" aria-label="风机／气泵单号" maxlength="120" autocomplete="off"><button type="submit" class="primary">保存</button><button type="button" class="secondary" data-cancel-equipment-tracking>取消</button><p role="status"></p></form>`:''}</dd></div>`:''}<div><dt>订单要求</dt><dd>${esc(o.requirements||'-')}</dd></div><div class="tracking-detail"><dt>物流单号</dt><dd>${trackingEntries(o).length?trackingEntries(o).map(x=>`<span><b>${esc(STEP_LABELS[x.step]||x.step)}</b>${esc(x.number)}</span>`).join(''):'-'}</dd></div></dl>${proofApplies(o)?`<section class="delivery-proof ${needsDeliveryProof(o)?'missing':'complete'}"><div><p class="kicker">DELIVERY PROOF</p><h3>${needsDeliveryProof(o)?'签收证明待补':'签收证明已完成'}</h3><span>${needsDeliveryProof(o)?'订单已送达，请上传签收证明图片。':`上传于 ${new Date(proofRecord(o).created_at).toLocaleString('zh-CN')}`}</span></div>${follower&&needsDeliveryProof(o)?`<form id="proofForm"><input name="proof" type="file" accept="image/*" required><button class="primary">上传签收证明</button><p class="error"></p></form>`:''}</section>`:''}<section class="image-section"><div><h3>签收证明</h3><span id="imageCount"></span></div><div id="orderImages" class="image-grid"><p>正在加载图片...</p></div></section>${handoff&&supervisor&&o.shopify_order_id?'<div class="actions"><button type="button" class="danger" id="deleteOrder">移入回收站</button></div>':''}${handoff?(o.current_step==='sales_supplement'&&profile?.role==='business'?`<div class="actions"><button class="primary" id="shopifyPlace">下单</button></div>`:o.current_step==='follower_create'&&follower?`<div class="actions"><button class="primary" id="shopifyCreate">创建订单</button></div>`:''):o.deleted_at&&follower?`<div class="actions">${o.shopify_fully_refunded_at?'':'<button id="restoreOrder">恢复订单</button>'}<button class="danger" id="permanentDelete">彻底删除</button></div>`:follower?`<div class="actions"><button id="editOrder">编辑订单</button>${canRollback?`<button class="rollback" id="rollback">回退上一步</button>`:""}${!['completed','batch_shipping'].includes(o.current_step)?`<button class="primary" id="advance" ${o.current_step==='production'&&!allFactoriesCompleted(o)?'disabled':''}>${o.current_step==='business_placed'?'确认已向工厂下单':o.current_step==='production'&&!allFactoriesCompleted(o)?'请先完成全部工厂生产':o.current_step==='production'&&o.split_shipping?'设置分批物流':o.current_step==='production'?'完成生产并发货':o.current_step==='ready_to_ship'||o.current_step==='shipping_selection'?'选择物流并开始发货':o.current_step==='tracking'?'填写物流单号并进入下一步':o.current_step==='air_pickup'?'确认已提取并开始签收计时':o.current_step==='delivery'?'确认已签收':o.current_step==='ocean_transit'?(trackingForStep(o,'ocean_transit')?(o.shipping_mode==='domestic_sea_port'?'确认到港并完成订单':'确认到港并进入下一步'):'填写海运单号并开始计时'):o.current_step==='last_mile'?(trackingForStep(o,'last_mile')?'确认送达':'填写约车单号并开始计时'):'确认完成当前步骤'}</button>`:""}<button class="danger" id="deleteOrder">删除订单</button></div>`:(isOrderSalesperson(o)?`<div class="actions"><button type="button" id="supplementOrder">修改/补充信息</button></div>`:"")}</div>`}
function orderAwaitingFactory(order){return !order?.deleted_at&&order?.current_step==='follower_create'&&!followerFactorySaved(order)}
function canReviewFactorySelection(o){return orderAwaitingFactory(o)&&canFollowOrders()}
function isEllaAccount(email){return String(email||'').trim().toLowerCase()==='sales@inflatable-zone.com'}
function orderAwaitingSalesperson(order){return !order?.deleted_at&&order?.current_step==='sales_supplement'}
function compareHomeOrders(a,b,direction,supervisor,ella){
 const pinned=supervisor?orderAwaitingFactory:ella?orderAwaitingSalesperson:null;
 const priority=pinned?Number(pinned(b))-Number(pinned(a)):0;
 return priority||(direction==='asc'?orderMoment(a).localeCompare(orderMoment(b)):orderMoment(b).localeCompare(orderMoment(a)));
}
function salespersonOrderNoLabel(o){return o?.salesperson_shared===true&&!o?.shopify_order_id?'自定义订单号':'后台订单号'}
function salespersonShippingLabel(value){const shipping=String(value||''),labels={domestic_sea:'海运',domestic_express:'快递',other:'其他',air_freight:'国内空运',domestic_sea_port:'国内海运到港',overseas_warehouse:'海外仓'};return labels[shipping]||shipping}
function salespersonBlowerLabel(value){const mapped={风机:'包风机',气泵:'包气泵'}[value];if(mapped)return mapped;return ['包风机','包气泵','不包风机','不包气泵'].includes(value)?value:String(value||'')}
function salespersonSubmittedValue(value){const text=value==null?'':String(value);return text.trim()?esc(text):'—'}
async function deleteOrderFromDialog(dialog,order,returnDialog){
 const button=dialog.querySelector('#deleteOrder');
 if(!button||button.disabled)return;
 if(!confirm('确定删除订单 '+order.order_no+' 吗？删除后只有主管账号能在回收站查看、恢复或彻底删除。'))return;
 button.disabled=true;
 try{
  await api('/rest/v1/rpc/soft_delete_order',{method:'POST',body:JSON.stringify({target_order_id:order.id})});
  dialog.close();returnDialog?.close();await refresh();
 }catch(error){button.disabled=false;alert(error.message||'订单删除失败')}
}
function factorySelectionReviewHtml(o){const note=o.abnormal_note||o.requirements||'';return `<div class="detail supervisor-sales-review"><button class="x" type="button">×</button><div class="detail-title"><div><p class="kicker">SALES ORDER</p><h2>待选择工厂</h2></div>${badge(o)}</div><p class="form-note">请先查看业务员备注和产品下单要求，再在底部选择工厂。</p>${typeof productRowsHtml==='function'?productRowsHtml(o):''}<dl class="supervisor-sales-fields"><div><dt>${salespersonOrderNoLabel(o)}</dt><dd>${salespersonSubmittedValue(o.order_no)}</dd></div><div><dt>产品名称</dt><dd>${salespersonSubmittedValue(o.product_name)}</dd></div><div><dt>数量</dt><dd>${salespersonSubmittedValue(o.quantity)}</dd></div><div><dt>尺寸</dt><dd>${salespersonSubmittedValue(o.size)}</dd></div><div><dt>负责业务员</dt><dd>${salespersonSubmittedValue(o.business_name)}</dd></div><div><dt>运输方式</dt><dd>${salespersonSubmittedValue(salespersonShippingLabel(o.shipping_mode))}</dd></div><div><dt>风机 / 气泵</dt><dd>${salespersonSubmittedValue(salespersonBlowerLabel(o.blower))}</dd></div><div class="wide"><dt>客户地址和联系信息</dt><dd>${salespersonSubmittedValue(o.customer_info)}${pendingAddressSlot(o)}</dd></div><div class="wide"><dt>订单备注</dt><dd>${salespersonSubmittedValue(note)}</dd></div><div class="wide"><dt>产品图片</dt><dd><div class="q-shopify-images supervisor-sales-images"></div></dd></div></dl>${followerFactoryAssignHtml(o)}${o.shopify_order_id&&isSupervisor()?'<div class="actions"><button type="button" class="danger" id="deleteOrder">移入回收站</button></div>':''}</div>`}
function mountSupervisorSalesImages(root,order){
 const gallery=root?.querySelector?.('.supervisor-sales-images');
 if(!gallery||!order)return;
 if(order.products?.length){
  void paintOrderProductImages(root,order);
  return;
 }
 appendShopifyImages(gallery,order.shopify_image_urls);
 void showUploadedProductImages(gallery,order.id);
}
function keepSupervisorFactoryAtBottom(root){const form=root?.querySelector?.('#followerFactoryForm'),detail=form?.closest?.('.detail')||form?.parentElement;if(!form||!detail||!String(detail.className||'').includes('supervisor-sales-review'))return;detail.append(form)}
function openOrderDetail(o,d){
 if(!d)return;
 d.innerHTML=detailHtml(o);
 d.showModal();
 bindFollowerFactoryAssign(d.querySelector('#followerFactoryForm'),o,d,!isSupervisor());
 mountSupervisorSalesImages(d,o);
 void mountIssueOrder(o,d);
 keepSupervisorFactoryAtBottom(d);
 void showPendingAddresses(d,[o]);
 void mountOrderFinancials(d,o);
 loadOrderImages(o.id);
 loadOrderTimeline(o.id);
 d.querySelectorAll('[data-complete-factory]').forEach(button=>button.addEventListener('click',()=>openFactoryCompletion(o,button.dataset.completeFactory,d)));
 d.querySelectorAll('[data-advance-shipment]').forEach(button=>button.addEventListener('click',()=>openShipmentAction(o,button.dataset.advanceShipment,d)));
 const proofForm=d.querySelector('#proofForm');
 if(proofForm)proofForm.onsubmit=async e=>{e.preventDefault();
 const file=new FormData(proofForm).get('proof');
 try{await uploadDeliveryProof(o.id,file);
 d.close();
 await refresh();
 reopenUpdatedOrder(o.id)}catch(x){proofForm.querySelector('.error').textContent=x.message}};
 d.querySelector('.x').onclick=()=>d.close();
 d.querySelector('#editOrder')?.addEventListener('click',()=>editExisting(o));
 d.querySelector('#editAbnormalNote')?.addEventListener('click',()=>openAbnormalNote(o,d));
 d.querySelector('#deleteOrder')?.addEventListener('click',()=>deleteOrderFromDialog(d,o));
 d.querySelector('#restoreOrder')?.addEventListener('click',async()=>{await api('/rest/v1/rpc/restore_deleted_order',{method:'POST',body:JSON.stringify({target_order_id:o.id})});
 d.close();
 statusFilter='active';
 await refresh()});
 d.querySelector('#permanentDelete')?.addEventListener('click',async e=>{if(!confirmPermanentDelete(o))return;
 const button=e.currentTarget;
 button.disabled=true;
 button.textContent='正在彻底删除…';
 try{await permanentlyDeleteOrder(o);
 d.close();
 await refresh()}catch(x){button.disabled=false;
 button.textContent='彻底删除';
 alert('彻底删除失败：'+x.message)}});
 d.querySelector('#shopifyPlace')?.addEventListener('click',()=>openShopifyPlace(o,d));
 d.querySelector('#supplementOrder')?.addEventListener('click',()=>openSalespersonSupplement(o,d));
 d.querySelector('#shopifyCreate')?.addEventListener('click',()=>openFollowerCreate(o,d));
 d.querySelector('#advance')?.addEventListener('click',()=>advanceOrder(o,d))
}
function bind(){const searchInput=$('#orderSearch'),searchClear=$('#clearOrderSearch');const syncSearchClear=()=>{if(searchClear)searchClear.hidden=!searchInput?.value};searchInput?.addEventListener('input',syncSearchClear);$('#orderSearchForm')?.addEventListener('submit',e=>{e.preventDefault();const next=searchInput?.value.trim()||'';if(next===searchQuery)return;searchQuery=next;currentPage=1;render()});searchClear?.addEventListener('click',()=>{searchQuery='';currentPage=1;render();setTimeout(()=>$('#orderSearch')?.focus(),0)});syncSearchClear();$('#partnerFilter')?.addEventListener('change',e=>{partnerFilter=e.target.value;factoryFilter='all';businessFilter='all';currentPage=1;render()});$('#factoryFilter')?.addEventListener('change',e=>{factoryFilter=e.target.value;partnerFilter='all';businessFilter='all';currentPage=1;render()});$('#businessFilter')?.addEventListener('change',e=>{businessFilter=e.target.value;partnerFilter='all';factoryFilter='all';currentPage=1;render()});$('#orderSortToggle')?.addEventListener('click',()=>{orderSort=orderSort==='desc'?'asc':'desc';currentPage=1;render()});$('#imageResource')?.addEventListener('click',()=>{let d=$('#resourceDialog');d.innerHTML='<div class="resource-modal"><button class="x">×</button><p class="kicker">IMAGE DOWNLOAD</p><h2>图片下载</h2><p>打开下载页面后请输入以下密码。</p><div class="password-box"><span>访问密码</span><b>5863160</b><button id="copyPassword">复制密码</button></div><a class="primary resource-open" href="https://bj36080.apps.aliyunfile.com/disk/s/vdvrmrh6Xnh?pwd=5863160&domainId=bj36080" target="_blank" rel="noopener">打开图片下载</a></div>';d.showModal();d.querySelector('.x').onclick=()=>d.close();d.querySelector('#copyPassword').onclick=async e=>{await navigator.clipboard.writeText('5863160');e.target.textContent='已复制'}});document.querySelectorAll('[data-alert]').forEach(b=>b.onclick=()=>{alertFilter=b.dataset.alert;statusFilter=alertFilter==='proof'?'delivered':'active';currentPage=1;render()});document.querySelectorAll('[data-status]').forEach(b=>b.onclick=()=>{statusFilter=b.dataset.status;alertFilter='all';workflowStepFilter='all';currentPage=1;render()});document.querySelectorAll('.x').forEach(b=>b.onclick=()=>b.closest('dialog').close());$('#logout')?.addEventListener('click',()=>{clearSession();profile=null;orders=[];render()});$('#login')?.addEventListener('click',()=>$('#auth').showModal());$('#login2')?.addEventListener('click',()=>$('#auth').showModal());
 function authErrorMessage(message){const m=String(message||'');if(/email rate limit exceeded|over_email_send_rate_limit/i.test(m))return '注册邮件发送次数已达上限，请稍后再试；这与密码无关。';if(/password.*(least|short|characters)|weak_password/i.test(m))return '密码至少填写 6 位，可以全部使用数字。';if(/already registered|user_already_exists/i.test(m))return '该邮箱已经注册，请直接点击“登录”。';if(/invalid login credentials/i.test(m))return '邮箱或密码不正确。';return m||'登录或注册失败，请稍后重试。'}
 $('#authForm').onsubmit=async e=>{e.preventDefault();let d=new FormData(e.target),button=e.submitter,mode=button.value;button.disabled=true;e.target.querySelector('.error').textContent='';try{let r=await api(mode==='signup'?'/auth/v1/signup':'/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email:d.get('email'),password:d.get('password'),data:{registration_role:registration,registration_invite:inviteToken||''}})});if(!r.access_token)throw Error('注册失败，请联系主管。');saveSession(r);await refresh()}catch(x){e.target.querySelector('.error').textContent=authErrorMessage(x.message)}finally{button.disabled=false}};
 document.querySelectorAll('.factory-export-check').forEach(node=>{node.addEventListener('click',event=>event.stopPropagation());const box=node.querySelector('input');box?.addEventListener('change',()=>{const id=box.dataset.factoryExport;if(box.checked)factoryExportSelection.add(id);else factoryExportSelection.delete(id);showFactoryExportProgress(factoryExportProgress)})});$('#selectFactoryOrdersPage')?.addEventListener('click',()=>{const boxes=[...document.querySelectorAll('[data-factory-export]')];if(!boxes.length)return;const clear=boxes.every(box=>box.checked);for(const box of boxes){box.checked=!clear;if(clear)factoryExportSelection.delete(box.dataset.factoryExport);else factoryExportSelection.add(box.dataset.factoryExport)}showFactoryExportProgress(factoryExportProgress)});$('#exportFactoryOrders')?.addEventListener('click',()=>{void exportSelectedFactoryOrders()});$('#newSalesOrder')?.addEventListener('click',()=>{void openSalespersonOrder()});$('#salespersonDrafts')?.addEventListener('click',()=>{void openSalespersonDrafts()});$('#newOrder')?.addEventListener('click',()=>{let d=$('#orderDialog');d.innerHTML=orderForm(true,true);d.showModal();d.querySelector('.x').onclick=()=>d.close();bindCustomerCheck(d.querySelector('form'));bindCustomerInfoRule(d.querySelector('form'));bindOrderFactoryFields(d.querySelector('form'));bindDestinationRisk(d.querySelector('form'));bindManualWorkmanship(d.querySelector('form'));d.querySelector('form').onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target),payload=Object.fromEntries(f),extraFactories=f.getAll('extra_factory').map(x=>String(x).trim()).filter(Boolean);delete payload.extra_factory;const factoryNames=[...new Set([String(payload.factory_name||'').trim(),...extraFactories].filter(Boolean))];if(!payload.factory_name&&factoryNames.length)payload.factory_name=factoryNames[0];payload.quantity=Number(payload.quantity);payload.needs_rendering=payload.needs_rendering==='true';if(!applyDestinationRisk(e.target,payload))return;if(dutyPrepaymentReady){payload.duty_prepaid=payload.duty_prepaid==='true';payload.duty_prepaid_note=String(payload.duty_prepaid_note||'').trim()||null}else{delete payload.duty_prepaid;delete payload.duty_prepaid_note}if(shipmentFeatureReady)payload.split_shipping=payload.split_shipping==='true';else delete payload.split_shipping;['shipping_mode','sea_region','overseas_method'].forEach(k=>{if(!payload[k])payload[k]=null});let step=firstStep(payload),initialStart=new Date(payload.order_date+'T00:00:00');payload.current_step=step.key;payload.step_started_at=initialStart.toISOString();payload.step_deadline=deadline(step.days,initialStart);const customerGap=customerInfoReminder(payload.customer_info);if(customerGap){e.target.querySelector('.error').textContent=customerGap;return}try{if(cfg.backend==='tencent-v1'){const submit=e.target.querySelector('button.primary');submit.disabled=true;e.target.inert=true;try{const created=await api('/rest/v1/rpc/create_follower_order',{method:'POST',body:JSON.stringify({...payload,factory_names:factoryNames})});d.close();showOrderStatusAfterChange(created.current_step==='business_placed'?'business_placed':'active');await refresh()}finally{submit.disabled=false;e.target.inert=false}return}let [o]=await api('/rest/v1/orders',{method:'POST',body:JSON.stringify(payload)});await api('/rest/v1/order_events',{method:'POST',body:JSON.stringify({order_id:o.id,step_key:step.key,started_at:o.step_started_at,deadline_at:o.step_deadline})});if(factoryFeatureReady&&factoryNames.length&&payload.inventory_mode!=='stock'){const active=step.key==='production';await api('/rest/v1/order_factories',{method:'POST',body:JSON.stringify(factoryNames.map(factory_name=>({order_id:o.id,factory_name,started_at:active?o.step_started_at:null,deadline_at:active?o.step_deadline:null})))})}await refresh()}catch(x){e.target.querySelector('.error').textContent=x.message}}});
 document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{if(b.disabled)return;currentPage=Number(b.dataset.page);render();document.querySelector('.order-panel')?.scrollIntoView({behavior:'smooth',block:'start'})});document.querySelectorAll('[data-order]').forEach(c=>c.onclick=event=>{if(event.target.closest?.('.factory-export-check'))return;const orderAction=event.target.closest?.('[data-order-view]');if(orderAction)event.stopPropagation?.();let o=orders.find(x=>x.id===c.dataset.order);if(o)void markOrderNotificationsRead(o.id);if(o&&!o.deleted_at&&o.current_step==='sales_supplement'&&profile?.role==='business'&&!isSupervisor()){openShopifyPlace(o);return}if(orderAction?.dataset.orderView==='place'&&canOpenSalespersonPlaceDetail(o)){if(o&&!o.deleted_at&&o.current_step==='follower_create'&&profile?.role==='business'&&isOrderSalesperson(o)){openSalespersonSupplement(o);return}if(o&&!o.deleted_at&&o.current_step!=='sales_supplement'&&o.current_step!=='follower_create'&&isOrderSalesperson(o)&&!isSupervisor()){openSalespersonSupplement(o);return}return}if(orderAction?.dataset.orderView!=='detail'){if(openFollowerCreate(o))return}let d=$('#detail');if(o)openOrderDetail(o,d)});
 $('#users')?.addEventListener('click',()=>showInvitesSecure());if(!session&&registration&&inviteToken)$('#auth').showModal();$('#partners')?.addEventListener('click',()=>managePartners());$('#weeklyReport')?.addEventListener('click',event=>{event.stopPropagation();void openWeeklyReport()});$('#profitAnalysis')?.addEventListener('click',()=>void openProfitAnalysis())}
async function completeStage(o,next,extra={},fixedDue=null,operationDate=null){
 if(stageTransitionBusy)throw Error('正在处理当前步骤，请勿重复点击');
 stageTransitionBusy=true;
 try{
  let occurredAt=operationDate||new Date().toISOString(),due=fixedDue||deadline(next.days,new Date(occurredAt));
  if(next.key!=='completed'&&!due)throw Error('下一阶段必须有截止时间');
  const [latest]=await api('/rest/v1/orders?id=eq.'+o.id+'&select=current_step');
  if(!latest)throw Error('订单不存在或已被删除');
  if(latest.current_step!==o.current_step){await refresh();throw Error('订单已在其他页面推进，已自动刷新，请按最新步骤操作')}
  let activeRows=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=id,step_key,note');
  if(activeRows.length!==1||activeRows[0].step_key!==o.current_step)activeRows=await repairStuckRollback(o);
  if(activeRows.length!==1||activeRows[0].step_key!==o.current_step){await refresh();throw Error('流程自动修复失败，请刷新后重试')}
  const active=activeRows[0],duplicate=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&step_key=eq.'+next.key+'&select=id');
  if(duplicate.length){
   if(/\[rollback-count:\d+\]/.test(String(active.note||'')))await api('/rest/v1/order_events?id=in.('+duplicate.map(x=>x.id).join(',')+')',{method:'DELETE'});
   else{await refresh();throw Error('该步骤已经发生过，系统已阻止重复执行')}
  }
  const transition=await api('/rest/v1/rpc/transition_order_stage',{method:'POST',body:JSON.stringify({target_order_id:o.id,target_current_step:o.current_step,target_next_step:next.key,target_deadline:due,target_shipping:extra.shipping_mode?extra:null,target_shipping_financials:extra.financials??null,target_tracking_no:(o.current_step==='tracking'||extra.shipping_mode==='air_freight')?(extra.tracking_no||null):null})});
  if(o.current_step==='business_placed'){if(cfg.backend==='tencent-v1')return;occurredAt=transition.started_at;due=transition.deadline_at}
  const stageNumber=(extra.stage_tracking_no||extra.tracking_no||'').trim();
  const orderPatch={current_step:next.key,step_started_at:occurredAt,step_deadline:due,rollback_used:false,updated_at:new Date().toISOString()};
  const forwarderPaid=next.key==='completed'&&forwarderPaymentReady?completionPaymentChoice():null;
  if(forwarderPaid!==null)orderPatch.forwarder_paid=forwarderPaid;
  if(extra.shipping_mode)Object.assign(orderPatch,{shipping_mode:extra.shipping_mode,forwarder_name:extra.forwarder_name,sea_region:extra.sea_region||null,overseas_method:extra.overseas_method||null,tracking_no:extra.tracking_no||null});
  const corrections=[
    api('/rest/v1/order_events?id=eq.'+active.id,{method:'PATCH',body:JSON.stringify({completed_at:occurredAt,completed_by:session.user.id,...(stageNumber?{note:trackingNoteWithMetadata(stageNumber,active.note)}:{})})}),
   api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&step_key=eq.'+next.key,{method:'PATCH',body:JSON.stringify({started_at:occurredAt,deadline_at:due})}),
   api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify(orderPatch)})
  ];
  if(factoryFeatureReady&&next.key==='production')corrections.push(api('/rest/v1/order_factories?order_id=eq.'+o.id+'&started_at=is.null',{method:'PATCH',body:JSON.stringify({started_at:occurredAt,deadline_at:due,updated_at:new Date().toISOString()})}));
  await Promise.all(corrections);
  const [advanced]=await api('/rest/v1/orders?id=eq.'+o.id+'&select=current_step,step_started_at,step_deadline,shipping_mode'),activeAfter=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=step_key,started_at,deadline_at');
  if(advanced?.current_step!==next.key||activeAfter.length!==1||activeAfter[0].step_key!==next.key)throw Error('步骤保存后校验失败，请刷新后重试');
 }finally{stageTransitionBusy=false}
}
async function repairStuckRollback(o){
 const rows=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&select=id,step_key,note,started_at,deadline_at,completed_at,created_at&order=started_at.asc,created_at.asc');
 const flow=flowFor(o).filter(step=>step!=='production_shipping'),activeRows=rows.filter(row=>!row.completed_at&&flow.includes(stableStepKey(row.step_key)));
 const canonicalStep=activeRows.length===1?activeRows[0].step_key:o.current_step,currentIndex=flow.indexOf(stableStepKey(canonicalStep));
 const targets=rows.filter(row=>row.step_key===canonicalStep).sort((a,b)=>String(b.started_at||b.created_at||'').localeCompare(String(a.started_at||a.created_at||'')));
 const target=activeRows.length===1?activeRows[0]:targets[0];
 if(!target||currentIndex<0)return [];
 const invalid=rows.filter(row=>{const index=flow.indexOf(stableStepKey(row.step_key));return row.id!==target.id&&(row.step_key==='production_shipping'||index<0||index>=currentIndex)});
 if(invalid.length)await api('/rest/v1/order_events?id=in.('+invalid.map(row=>row.id).join(',')+')',{method:'DELETE'});
 await api('/rest/v1/order_events?id=eq.'+target.id,{method:'PATCH',body:JSON.stringify({completed_at:null,completed_by:null,note:noteWithRollbackCount(target.completed_at?resetNumberStageNote(target.note,canonicalStep):target.note,Math.max(1,rollbackCountFromRows(o,rows)))})});
 const reset={current_step:canonicalStep,step_started_at:target.started_at,step_deadline:target.deadline_at,updated_at:new Date().toISOString()};
 if(canonicalStep==='production'||canonicalStep==='shipping_selection')Object.assign(reset,{shipped_at:null,shipping_mode:null,forwarder_name:null,sea_region:null,overseas_method:null,tracking_no:null,...(shipmentFeatureReady?{blower_tracking_no:null}:{})});
 await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify(reset)});
 return api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=id,step_key,note');
}
function operationDateValue(value){return new Date(value+'T00:00:00').toISOString()}
function reopenUpdatedOrder(orderId){
 const updated=orders.find(x=>x.id===orderId);if(!updated)return;
 if(new URLSearchParams(location.search).get('profit-analysis')==='1'){openOrderDetail(updated,$('#detail'));return}
 let card=[...document.querySelectorAll('.order-card[data-order]')].find(x=>x.dataset.order===orderId);
 if(!card){alertFilter='all';statusFilter=updated.deleted_at?'deleted':updated.current_step==='completed'?'delivered':updated.current_step==='business_placed'?'business_placed':'active';currentPage=1;render();card=[...document.querySelectorAll('.order-card[data-order]')].find(x=>x.dataset.order===orderId)}
 if(card)setTimeout(()=>card.click(),0)
}
function openAbnormalNote(o,detailDialog){let d=$('#orderDialog');d.innerHTML=`<form id="abnormalNoteForm"><button class="x" type="button">×</button><p class="kicker">ORDER NOTE</p><h2>订单备注</h2><label>跟进情况<textarea name="abnormal_note" maxlength="1000" placeholder="填写订单情况、处理进度或下一步安排">${esc(o.abnormal_note||'')}</textarea></label><p class="error"></p><button class="primary">保存备注</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async e=>{e.preventDefault();try{const note=String(new FormData(form).get('abnormal_note')||'').trim();await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify({abnormal_note:note||null,updated_at:new Date().toISOString()})});d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(x){form.querySelector('.error').textContent=x.message}}}
function openFactoryCompletion(o,rowId,detailDialog){const row=factoryRecords.find(x=>x.id===rowId);if(!row)return;let d=$('#orderDialog'),today=new Date().toISOString().slice(0,10);d.innerHTML=`<form id="factoryCompletionForm"><button class="x" type="button">×</button><p class="kicker">FACTORY COMPLETE</p><h2>确认“${esc(row.factory_name)}”完成生产</h2><p class="form-note">只结束该工厂的生产计时；全部工厂完成后，才能统一完成生产并发货。</p><label>实际完成日期 *<input name="operation_date" type="date" value="${today}" required></label><p class="error"></p><button class="primary">确认该工厂完成</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async e=>{e.preventDefault();try{const completedAt=operationDateValue(new FormData(form).get('operation_date'));await api('/rest/v1/order_factories?id=eq.'+rowId,{method:'PATCH',body:JSON.stringify({completed_at:completedAt,completed_by:session.user.id,updated_at:new Date().toISOString()})});d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(x){form.querySelector('.error').textContent=x.message}}}
async function advanceOrder(o,detailDialog){const [latest]=await api('/rest/v1/orders?id=eq.'+o.id+'&select=*');if(!latest){detailDialog.close();await refresh();return}if(latest.current_step!==o.current_step){detailDialog.close();await refresh();reopenUpdatedOrder(o.id);return}const active=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=step_key');if(active.length!==1||active[0].step_key!==latest.current_step){await repairStuckRollback(latest);detailDialog.close();await refresh();reopenUpdatedOrder(o.id);return}if(latest.current_step==='production'&&latest.split_shipping&&shipmentFeatureReady)return openBatchShippingSetup(latest,detailDialog);if(['production','production_shipping','ready_to_ship','shipping_selection'].includes(latest.current_step))return openShippingSetup(latest,detailDialog);if(latest.current_step==='tracking')return openTrackingSetup(latest,detailDialog);return openStageCompletion(latest,detailDialog)}
async function openStageCompletion(o,detailDialog){let d=$('#orderDialog'),factoryOrder=o.current_step==='business_placed',today=factoryOrder?singaporeToday():new Date().toISOString().slice(0,10),numberStage=['ocean_tracking','last_mile_tracking'].includes(o.current_step);d.innerHTML=`<form id="stageDateForm"><button class="x" type="button">×</button><p class="kicker">STAGE ACTION</p><h2>${factoryOrder?'确认已向工厂下单':numberStage?STEP_LABELS[o.current_step]+'并进入下一步':'完成“'+STEP_LABELS[o.current_step]+'”'}</h2><p class="form-note">${numberStage?'保存单号后将立即进入“'+STEP_LABELS[nextStep(o,o.current_step).key]+'”，并从操作日期开始该阶段计时。':'确认实际完成后，才会进入下一阶段并重新独立计时。'}</p><div class="${numberStage?'grid':''}">${numberStage?`<label>${STEP_LABELS[o.current_step]} *<input name="stage_tracking_no" required autofocus></label>`:''}<label>操作日期 *<input name="operation_date" type="date" value="${today}" ${factoryOrder?'readonly':''} required></label>${factoryOrder&&o.factory_order_no?`<label>工厂单号<input value="${esc(o.factory_order_no)}" readonly></label>`:''}</div><p class="error"></p>${factoryOrder?'<button type="button" class="secondary" data-download-factory-order>下载工厂下单表</button> ':''}<button class="primary">${factoryOrder?'确认下单并移入进行中':numberStage?'保存单号并进入下一步':'确认完成并进入下一步'}</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();if(factoryOrder)bindFactoryOrderDownload(form,o);form.onsubmit=async e=>{e.preventDefault();try{const values=new FormData(form),operationDate=operationDateValue(values.get('operation_date')),next=nextStep(o,o.current_step);if(numberStage){const number=String(values.get('stage_tracking_no')||'').trim();if(!number)throw Error('请填写本阶段单号');await completeStage(o,next,{stage_tracking_no:number},null,operationDate)}else{const fixedDue=o.current_step==='rendering'?deadline(11,new Date(o.order_date+'T00:00:00')):null;await completeStage(o,next,{},fixedDue,operationDate)}d.close();detailDialog.close();if(factoryOrder)showOrderStatusAfterChange('active');await refresh();if(!factoryOrder)reopenUpdatedOrder(o.id)}catch(x){form.querySelector('.error').textContent=x.message}}}
function batchRowFields(index,o){const forwarders=partners.filter(p=>p.kind==='forwarder');return `<div class="batch-config-row" data-batch-row><button type="button" class="remove-batch" aria-label="删除本批">×</button><label>批次名称 *<input name="batch_name" value="第${index}批" required></label><label>数量 *<input name="batch_quantity" type="number" min="1" max="${o.quantity}" required></label><label>实际发货日期 *<input name="batch_shipped_at" type="date" value="${singaporeToday()}" required></label><label>发货方式 *<select name="batch_shipping_mode" required><option value="">请选择</option><option value="domestic_express">国内快递</option><option value="air_freight">国内空运</option><option value="domestic_sea">国内发海运</option><option value="domestic_sea_port">国内海运到港</option><option value="overseas_warehouse">海外仓发货</option></select></label><label>物流商 / 货代 *<input name="batch_forwarder_name" list="batchForwarders" required></label><label>海运区域<select name="batch_sea_region"><option value="">不适用</option><option value="non_europe">美国</option><option value="europe">非美国</option></select></label><label>海外仓方式<select name="batch_overseas_method"><option value="">不适用</option><option value="express">快递</option><option value="truck">卡派</option></select></label>${shippingEquipmentTracking(o,true)}</div>`}
function openBatchShippingSetup(o,detailDialog){if(!allFactoriesCompleted(o)){alert('请先分别确认所有工厂完成生产。');return}let d=$('#orderDialog'),forwarders=partners.filter(p=>p.kind==='forwarder');d.innerHTML=`<form id="batchShippingForm"><button class="x" type="button">×</button><p class="kicker">SPLIT SHIPMENTS</p><h2>设置分批物流</h2>${shippingEquipmentNotice(o)}<p class="form-note">每一批立即进入自己的物流流程并独立计时；任意一批超时，整张订单都会异常。各批数量合计必须等于订单数量 ${o.quantity}。</p><div id="batchRows">${batchRowFields(1,o)}${batchRowFields(2,o)}</div><button type="button" id="addBatch" class="secondary">＋ 添加一批</button>${shippingFinancialSection(o)}<datalist id="batchForwarders">${forwarders.map(p=>`<option value="${esc(p.name)}">`).join('')}</datalist><p class="error"></p><button class="primary">确认分批发货并开始计时</button></form>`;d.showModal();const form=d.querySelector('form'),rows=d.querySelector('#batchRows'),financials=prepareShippingFinancials(form,o);const bindRemove=()=>rows.querySelectorAll('.remove-batch').forEach(b=>b.onclick=()=>{if(rows.children.length<=2)return alert('分批发货至少需要两批');b.closest('[data-batch-row]').remove();financials.sync()});bindRemove();d.querySelector('#addBatch').onclick=()=>{rows.insertAdjacentHTML('beforeend',batchRowFields(rows.children.length+1,o));bindRemove();financials.sync()};d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async e=>{e.preventDefault();try{const configs=[...rows.querySelectorAll('[data-batch-row]')].map(row=>{const get=n=>row.querySelector('[name="'+n+'"]:enabled')?.value?.trim()||'';return {batch_name:get('batch_name'),quantity:Number(get('batch_quantity')),shipped_at:new Date(get('batch_shipped_at')+'T00:00:00+08:00').toISOString(),shipping_mode:get('batch_shipping_mode'),forwarder_name:get('batch_forwarder_name'),sea_region:get('batch_sea_region')||null,overseas_method:get('batch_overseas_method')||null,blower_tracking_no:get('batch_blower_tracking_no')||null}});if(configs.some(x=>!x.batch_name||!x.quantity||!x.shipping_mode||!x.forwarder_name))throw Error('请完整填写每一批的名称、数量、发货方式和物流商');if(configs.reduce((n,x)=>n+x.quantity,0)!==Number(o.quantity))throw Error('各批数量合计必须等于订单数量 '+o.quantity);for(const x of configs){if(['domestic_sea','domestic_sea_port'].includes(x.shipping_mode)&&!x.sea_region)throw Error(x.batch_name+'：请选择海运区域');if(x.shipping_mode==='overseas_warehouse'&&!x.overseas_method)throw Error(x.batch_name+'：请选择海外仓方式');const next=nextShipping(x);x.current_step=next.key;x.step_started_at=x.shipped_at;x.step_deadline=deadline(next.days,new Date(x.shipped_at));x.order_id=o.id}const shippingFinancials=await financials.read();await api('/rest/v1/rpc/start_order_shipments',{method:'POST',body:JSON.stringify({target_order_id:o.id,batches:configs,financials:shippingFinancials})});d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(x){form.querySelector('.error').textContent=x.message}}}
async function syncParentFromShipments(orderId){const rows=await api('/rest/v1/order_shipments?order_id=eq.'+orderId+'&select=*'),active=rows.filter(x=>!x.completed_at);if(!rows.length)return;if(!active.length){const done=rows.map(x=>x.completed_at).sort().at(-1)||new Date().toISOString(),patch={current_step:'completed',step_started_at:done,step_deadline:null,status:'delivered',updated_at:new Date().toISOString()},forwarderPaid=forwarderPaymentReady?completionPaymentChoice():null;if(forwarderPaid!==null)patch.forwarder_paid=forwarderPaid;await api('/rest/v1/orders?id=eq.'+orderId,{method:'PATCH',body:JSON.stringify(patch)});await api('/rest/v1/order_events?order_id=eq.'+orderId+'&step_key=eq.batch_shipping&completed_at=is.null',{method:'PATCH',body:JSON.stringify({completed_at:done,completed_by:session.user.id})})}else{const due=active.map(x=>x.step_deadline).filter(Boolean).sort()[0]||null;await api('/rest/v1/orders?id=eq.'+orderId,{method:'PATCH',body:JSON.stringify({current_step:'batch_shipping',step_deadline:due,updated_at:new Date().toISOString()})})}}
function shipmentTrackingField(row){if(['ocean_tracking','ocean_transit'].includes(row.current_step))return 'ocean_tracking_no';if(['last_mile_tracking','last_mile'].includes(row.current_step))return 'last_mile_tracking_no';return 'tracking_no'}
function openShipmentAction(o,rowId,detailDialog){const row=shipmentRecords.find(x=>x.id===rowId);if(!row)return;const field=shipmentTrackingField(row),saved=String(row[field]||''),numberOnly=['ocean_transit','last_mile'].includes(row.current_step)&&!saved,trackingAdvance=row.current_step==='tracking',needNumber=numberOnly||trackingAdvance,today=new Date().toISOString().slice(0,10);let d=$('#orderDialog');d.innerHTML=`<form id="shipmentActionForm"><button class="x" type="button">×</button><p class="kicker">BATCH · ${esc(row.batch_name)}</p><h2>${needNumber?'填写'+STEP_LABELS[row.current_step]+'单号':row.current_step==='completed'?'本批次已完成':row.current_step==='ocean_transit'&&row.shipping_mode==='domestic_sea_port'?'确认到港':'确认完成'+STEP_LABELS[row.current_step]}</h2><p class="form-note">${numberOnly?'本次只保存单号并开始本阶段计时，不会进入下一步。':trackingAdvance?'填写单号后进入等待送达并开始新计时。':'确认后才进入下一步。'}</p>${needNumber?`<label>单号 *<input name="tracking_no" required autofocus></label>`:saved?`<p class="saved-stage-number">已填单号：<b>${esc(saved)}</b></p>`:''}<label>操作日期 *<input name="operation_date" type="date" value="${today}" required></label><p class="error"></p><button class="primary">${numberOnly?'保存单号并开始计时':trackingAdvance?'保存并进入等待送达':row.current_step==='ocean_transit'&&row.shipping_mode==='domestic_sea_port'?'确认到港并完成本批次':'确认完成并进入下一步'}</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async e=>{e.preventDefault();try{const f=new FormData(form),at=operationDateValue(f.get('operation_date')),number=String(f.get('tracking_no')||'').trim();if(needNumber&&!number)throw Error('请填写单号');if(numberOnly){const days=row.current_step==='ocean_transit'?oceanTransitDays(row):7,due=deadline(days,new Date(at));await api('/rest/v1/order_shipments?id=eq.'+row.id,{method:'PATCH',body:JSON.stringify({[field]:number,step_started_at:at,step_deadline:due,updated_at:new Date().toISOString()})})}else{const next=nextStep(row,row.current_step),completed=next.key==='completed',due=completed?null:deadline(next.days,new Date(at)),patch={...trackingFieldsOnEntry(next.key),current_step:next.key,step_started_at:at,step_deadline:due,updated_at:new Date().toISOString(),...(trackingAdvance?{tracking_no:number}:{}),...(completed?{completed_at:at}:{})};await api('/rest/v1/order_shipments?id=eq.'+row.id,{method:'PATCH',body:JSON.stringify(patch)});await Promise.allSettled([api('/rest/v1/order_shipment_events?shipment_id=eq.'+row.id+'&completed_at=is.null',{method:'PATCH',body:JSON.stringify({completed_at:at,completed_by:session.user.id,note:needNumber?TRACKING_NOTE_PREFIX+number:null})}),api('/rest/v1/order_shipment_events',{method:'POST',body:JSON.stringify({shipment_id:row.id,step_key:next.key,started_at:at,deadline_at:due})})])}await syncParentFromShipments(o.id);d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(x){form.querySelector('.error').textContent=x.message}}}
function openShippingSetup(o,detailDialog){if(o.current_step==='production'&&!allFactoriesCompleted(o)){alert('请先分别确认所有工厂完成生产，再统一完成生产并发货。');return}let d=$('#orderDialog'),forwarders=partners.filter(p=>p.kind==='forwarder');d.innerHTML=`<form id="shippingForm"><button class="x" type="button">×</button><p class="kicker">SHIPPING SETUP</p><h2>${o.current_step==='production'?'完成生产并发货':'选择物流并开始发货'}</h2>${shippingEquipmentNotice(o)}<p class="form-note">保存后将完成“${STEP_LABELS[o.current_step]}”，记录发货交接，并在同一时刻立即进入有截止日期的下一阶段。</p><div class="grid"><label>操作／实际发货日期 *<input name="shipped_at" type="date" value="${singaporeToday(o.shipped_at?new Date(o.shipped_at):new Date())}" required></label><label>发货方式 *<select name="shipping_mode" required><option value="" disabled ${!o.shipping_mode?'selected':''}>请选择</option><option value="domestic_express" ${o.shipping_mode==='domestic_express'?'selected':''}>国内快递</option><option value="air_freight" ${o.shipping_mode==='air_freight'?'selected':''}>国内空运</option><option value="domestic_sea" ${o.shipping_mode==='domestic_sea'?'selected':''}>国内发海运</option><option value="domestic_sea_port" ${o.shipping_mode==='domestic_sea_port'?'selected':''}>国内海运到港</option><option value="overseas_warehouse" ${o.shipping_mode==='overseas_warehouse'?'selected':''}>海外仓发货</option></select></label><label data-air>国内空运单号 *<input name="tracking_no" value="${esc(o.tracking_no||'')}" placeholder="请填写国内空运单号"></label><label>物流商 / 货代 *<input name="forwarder_name" value="${esc(o.forwarder_name||'')}" list="shippingForwarders" required placeholder="请选择或填写"></label>${shippingEquipmentTracking(o)}<label data-sea>海运区域 *<select name="sea_region"><option value="">请选择</option><option value="non_europe" ${o.sea_region==='non_europe'?'selected':''}>美国</option><option value="europe" ${o.sea_region==='europe'?'selected':''}>非美国</option></select></label><label data-warehouse>海外仓方式 *<select name="overseas_method"><option value="">请选择</option><option value="express" ${o.overseas_method==='express'?'selected':''}>快递</option><option value="truck" ${o.overseas_method==='truck'?'selected':''}>卡派</option></select></label></div>${shippingFinancialSection(o)}<datalist id="shippingForwarders">${forwarders.map(p=>`<option value="${esc(p.name)}">`).join('')}</datalist><p class="error"></p><button class="primary">确认并开始计时</button></form>`;d.showModal();const form=d.querySelector('form'),financials=prepareShippingFinancials(form,o),mode=form.elements.shipping_mode,toggle=()=>{form.querySelector('[data-sea]').hidden=!['domestic_sea','domestic_sea_port'].includes(mode.value);form.querySelector('[data-warehouse]').hidden=mode.value!=='overseas_warehouse';form.querySelector('[data-air]').hidden=mode.value!=='air_freight'};toggle();mode.onchange=toggle;d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async e=>{e.preventDefault();let f=new FormData(form),payload={shipping_mode:f.get('shipping_mode'),forwarder_name:f.get('forwarder_name').trim(),sea_region:f.get('sea_region')||null,overseas_method:f.get('overseas_method')||null,tracking_no:String(f.get('tracking_no')||'').trim()||null,blower_tracking_no:String(f.get('blower_tracking_no')||'').trim()||null,shipped_at:new Date(f.get('shipped_at')+'T00:00:00+08:00').toISOString()};if(payload.shipping_mode==='air_freight'&&!payload.tracking_no)return form.querySelector('.error').textContent='请填写国内空运单号';if(['domestic_sea','domestic_sea_port'].includes(payload.shipping_mode)&&!payload.sea_region)return form.querySelector('.error').textContent='请选择海运区域';if(payload.shipping_mode==='overseas_warehouse'&&!payload.overseas_method)return form.querySelector('.error').textContent='请选择海外仓方式';try{payload.financials=await financials.read();let next=nextShipping({...o,...payload});if(next.days==null)throw Error('发货参数不完整，无法开始计时');await completeStage(o,next,payload,deadline(next.days,new Date(payload.shipped_at)),payload.shipped_at);if(cfg.backend!=='tencent-v1'&&shipmentFeatureReady&&payload.blower_tracking_no)await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify({blower_tracking_no:payload.blower_tracking_no,updated_at:new Date().toISOString()})});d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(x){form.querySelector('.error').textContent=x.message}}}
function openTrackingSetup(o,detailDialog){let d=$('#orderDialog');d.innerHTML=`<form id="trackingForm"><button class="x" type="button">×</button><p class="kicker">TRACKING</p><h2>填写物流单号</h2><p class="form-note">保存物流单号后，订单进入“等待送达”并立即开始送达计时。</p><div class="grid"><label>物流单号 *<input name="tracking_no" value="${esc(o.tracking_no||'')}" required autofocus></label><label>操作日期 *<input name="operation_date" type="date" value="${new Date().toISOString().slice(0,10)}" required></label></div><p class="error"></p><button class="primary">保存并进入下一步</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async e=>{e.preventDefault();try{const values=new FormData(form),operationDate=operationDateValue(values.get('operation_date')),next=nextStep(o,o.current_step),trackingNumber=String(values.get('tracking_no')||'').trim();if(!trackingNumber)throw Error('请填写物流单号');await completeStage(o,next,{tracking_no:trackingNumber},null,operationDate);d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(x){form.querySelector('.error').textContent=x.message}}}
async function permanentlyDeleteOrder(o){const images=await api('/rest/v1/order_images?order_id=eq.'+o.id+'&select=object_path');await api('/rest/v1/rpc/permanently_delete_order',{method:'POST',body:JSON.stringify({target_order_id:o.id})});const failed=[];for(const row of images){const safePath=String(row.object_path).split('/').map(encodeURIComponent).join('/');try{const res=await fetch(cfg.url+'/storage/v1/object/order-images/'+safePath,{method:'DELETE',headers:{apikey:cfg.key,Authorization:'Bearer '+session.access_token}});if(!res.ok)failed.push(row.object_path)}catch{failed.push(row.object_path)}}if(failed.length)console.warn('订单已删除，但部分历史图片未能清理',failed)}
function confirmPermanentDelete(o){const expected=String(o.order_no||'').trim(),typed=String(prompt('彻底删除后无法恢复。请输入订单号确认：')||'').trim(),normalize=value=>value.replace(/^#/,'').replace(/\s+/g,'').toLowerCase();if(!typed)return false;if(normalize(typed)!==normalize(expected)){alert('订单号不一致，未执行删除。请完整输入：'+expected);return false}return true}
const ROLLBACK_COUNT_PATTERN=/\s*\[rollback-count:(\d+)\]/g;
function rollbackCountFromRows(o,rows){if(o.rollback_used)return 2;const active=rows.find(x=>x.step_key===o.current_step&&!x.completed_at),match=String(active?.note||'').match(/\[rollback-count:(\d+)\]/);return Math.min(2,Number(match?.[1]||0))}
function noteWithRollbackCount(note,count){const clean=String(note||'').replace(ROLLBACK_COUNT_PATTERN,'').trim();return (clean?clean+' ':'')+'[rollback-count:'+count+']'}
async function rollbackOrder(o){
 const flow=flowFor(o).filter(step=>step!=='production_shipping'),currentIndex=flow.indexOf(stableStepKey(o.current_step));
 if(currentIndex<=0)throw Error('当前已是第一步，无法继续回退');
 const rows=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&select=*&order=started_at.asc,created_at.asc'),used=rollbackCountFromRows(o,rows);
 if(used>=2)throw Error('本次流程最多只能连续回退两次');
 const candidates=rows.filter(row=>{const index=flow.indexOf(stableStepKey(row.step_key));return index>=0&&index<currentIndex}).sort((a,b)=>flow.indexOf(b.step_key)-flow.indexOf(a.step_key)||String(b.started_at||'').localeCompare(String(a.started_at||'')));
 const target=candidates[0];
 if(!target)throw Error('找不到上一步的流程记录');
 const targetIndex=flow.indexOf(stableStepKey(target.step_key)),nextCount=used+1;
 const remove=rows.filter(row=>{const index=flow.indexOf(stableStepKey(row.step_key));return row.id!==target.id&&(row.step_key==='production_shipping'||index===targetIndex||index>targetIndex)});
 const reset={current_step:target.step_key,step_started_at:target.started_at,step_deadline:target.deadline_at,rollback_used:nextCount>=2,updated_at:new Date().toISOString()};
 if(target.step_key==='production'||target.step_key==='shipping_selection')Object.assign(reset,{shipped_at:null,shipping_mode:null,forwarder_name:null,sea_region:null,overseas_method:null,tracking_no:null,...(shipmentFeatureReady?{blower_tracking_no:null}:{})});
 try{
  await api('/rest/v1/order_events?id=eq.'+target.id,{method:'PATCH',body:JSON.stringify({completed_at:null,completed_by:null,note:noteWithRollbackCount(resetNumberStageNote(target.note,target.step_key),nextCount)})});
  await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify(reset)});
  if(remove.length)await api('/rest/v1/order_events?id=in.('+remove.map(row=>row.id).join(',')+')',{method:'DELETE'});
 }catch(error){
  try{await repairStuckRollback({...o,...reset})}catch(repairError){throw Error('回退未完成，自动恢复失败：'+repairError.message)}
 }
 let [verifiedOrder]=await api('/rest/v1/orders?id=eq.'+o.id+'&select=current_step'),verifiedEvents=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=id,step_key');
 if(verifiedOrder?.current_step!==target.step_key||verifiedEvents.length!==1||verifiedEvents[0].step_key!==target.step_key){
  await repairStuckRollback({...o,...reset});
  [verifiedOrder]=await api('/rest/v1/orders?id=eq.'+o.id+'&select=current_step');
  verifiedEvents=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=id,step_key');
 }
 if(verifiedOrder?.current_step!==target.step_key||verifiedEvents.length!==1||verifiedEvents[0].step_key!==target.step_key)throw Error('回退后状态仍不一致，系统已停止操作');
}

document.addEventListener('click',async event=>{const button=event.target.closest?.('#rollback');if(!button)return;event.preventDefault();event.stopImmediatePropagation();const dialog=button.closest('#detail'),orderNo=dialog?.querySelector('.detail-title .kicker')?.textContent?.trim(),order=orders.find(x=>String(x.order_no).trim()===orderNo);if(!order){alert('无法识别当前订单，请刷新后重试');return}if(!confirm('确定回退上一步吗？同一流程最多可以连续回退两次。'))return;button.disabled=true;button.textContent='正在回退…';try{await rollbackOrder(order);dialog.close();await refresh();reopenUpdatedOrder(order.id)}catch(error){button.disabled=false;button.textContent='回退上一步';alert('回退失败：'+error.message)}},true);
function manageUsers(){let d=$('#manage');d.innerHTML=`<div class="detail"><button class="x">×</button><h2>用户管理</h2>${profiles.map(p=>`<label>${esc(p.email)}<select data-role="${p.id}"><option value="business" ${p.role==='business'?'selected':''}>业务员</option><option value="follower" ${p.role==='follower'?'selected':''}>跟单</option></select></label>`).join('')}</div>`;d.showModal();d.querySelector('.x').onclick=()=>d.close();d.querySelectorAll('[data-role]').forEach(s=>s.onchange=()=>api(`/rest/v1/profiles?id=eq.${s.dataset.role}`,{method:'PATCH',body:JSON.stringify({role:s.value})}))}
function managePartners(){
 if(!canFollowOrders())return;
 const d=$('#manage');
 d.innerHTML=`<div class="detail"><button class="x" aria-label="关闭">×</button><h2>工厂 / 货代</h2>
 <form id="partnerForm"><select name="kind" aria-label="类型"><option value="factory">工厂</option><option value="forwarder">货代</option></select>
 <input name="name" required aria-label="名称" placeholder="名称"><button class="primary">新增</button>
 <button type="button" hidden>取消编辑</button></form><p role="status"></p>
 ${partners.map((p,i)=>`<p>${p.kind==='factory'?'工厂':'货代'} · ${esc(p.name)} <button type="button" data-edit-partner="${i}">编辑</button></p>`).join('')}</div>`;
 d.showModal();
 d.querySelector('.x').onclick=()=>d.close();
 const form=d.querySelector('form'), {kind,name}=form.elements, submit=form.querySelector('.primary'), cancel=form.querySelector('[type=button]'), status=d.querySelector('[role=status]');
 let current=null;
 function edit(row){
   current=row;
   kind.disabled=Boolean(row);
   kind.value=row?.kind||'factory';
   name.value=row?.name||'';
   submit.textContent=row?'保存':'新增';
   cancel.hidden=!row;
   status.textContent=row?'修改名称仅更新名录，历史订单保留原名称。':'';
   name.focus();
   name.select();
 }
 cancel.onclick=()=>edit(null);
 d.querySelectorAll('[data-edit-partner]').forEach(button=>{
   const partner=partners[button.dataset.editPartner];
   button.onclick=()=>edit(partner);
 });
 form.onsubmit=async event=>{
   event.preventDefault();
   if(submit.disabled)return;
   const value=name.value.trim();
   if(!value){status.textContent='请填写名称';return}
   submit.disabled=true;
   try{
     const rows=await api('/rest/v1/partners'+(current?'?id=eq.'+encodeURIComponent(current.id):''),{
       method:current?'PATCH':'POST',body:JSON.stringify(current?{name:value}:{kind:kind.value,name:value,active:true})
     });
     if(!rows.length)throw Error('记录已变更，请刷新重试');
     const reopen=d.open;
     await refresh();
     if(reopen && !document.querySelector('dialog[open]'))managePartners();
   }catch(error){status.textContent=error.message}
   finally{submit.disabled=false}
 };
}



async function repairOrderFlow(order,events){const flow=flowFor(order),counts=new Map();for(const event of events)counts.set(event.step_key,(counts.get(event.step_key)||0)+1);const duplicates=[...counts].filter(([key,count])=>count>1&&flow.includes(key)).sort((x,y)=>flow.indexOf(x[0])-flow.indexOf(y[0]));if(!duplicates.length)throw Error('没有检测到重复步骤');const duplicateIndex=flow.indexOf(duplicates[0][0]);let previousIndex=duplicateIndex-1;while(previousIndex>=0&&flow[previousIndex]==='production_shipping')previousIndex--;if(previousIndex<0)throw Error('无法确定可恢复的步骤');const previousKey=flow[previousIndex],previousEvent=events.filter(e=>e.step_key===previousKey).sort((x,y)=>String(x.started_at).localeCompare(String(y.started_at)))[0];if(!previousEvent)throw Error('缺少上一有效步骤记录');const invalid=events.filter(e=>{const p=flow.indexOf(e.step_key);return p>previousIndex||p<0});if(invalid.length)await api('/rest/v1/order_events?id=in.('+invalid.map(e=>e.id).join(',')+')',{method:'DELETE'});await api('/rest/v1/order_events?id=eq.'+previousEvent.id,{method:'PATCH',body:JSON.stringify({completed_at:null,completed_by:null})});const reset={current_step:previousKey,step_started_at:previousEvent.started_at,step_deadline:previousEvent.deadline_at,rollback_used:false,updated_at:new Date().toISOString()};if(previousKey==='production'||previousKey==='shipping_selection')Object.assign(reset,{shipped_at:null,shipping_mode:null,forwarder_name:null,sea_region:null,overseas_method:null,tracking_no:null});await api('/rest/v1/orders?id=eq.'+order.id,{method:'PATCH',body:JSON.stringify(reset)})}
async function loadOrderTimeline(orderId){let box=$('#orderTimeline');if(!box)return;try{let rows=await api('/rest/v1/order_events?order_id=eq.'+orderId+'&select=*&order=started_at.asc,created_at.asc');if(!rows.length){box.innerHTML='<p class="timeline-empty">暂无步骤记录</p>';return}const hasFactoryHandoff=rows.some(row=>row.step_key==='business_placed'),rawRows=rows.filter(row=>!(hasFactoryHandoff&&row.completed_at&&['sales_supplement','follower_create'].includes(row.step_key))),fmt=v=>v?new Date(v).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}):'';const order=orders.find(o=>o.id===orderId),rawCounts=new Map();for(const row of eventsWithinCurrentFlow(order,rawRows))rawCounts.set(row.step_key,(rawCounts.get(row.step_key)||0)+1);const validRows=eventsWithinCurrentFlow(order,rawRows).filter(row=>row.step_key!=='production_shipping'),hasFutureRows=validRows.length!==rawRows.filter(row=>row.step_key!=='production_shipping').length,corrupted=[...rawCounts].some(([key,count])=>count>1&&flowFor(order).includes(key)),uniqueRows=new Map();rows=validRows;for(const row of rows){const saved=uniqueRows.get(row.step_key);if(!saved||(!row.completed_at&&saved.completed_at))uniqueRows.set(row.step_key,row)}rows=[...uniqueRows.values()];const canonical=order?['business_placed',...flowFor(order)]:[],position=key=>{const p=canonical.indexOf(key);return p<0?999:p};rows.sort((x,y)=>position(x.step_key)-position(y.step_key)||String(x.started_at).localeCompare(String(y.started_at)));const productionIndex=rows.findIndex(r=>r.step_key==='production'),productionRow=productionIndex>=0?rows[productionIndex]:null,handoffAt=order?.shipped_at||productionRow?.completed_at;if(order?.inventory_mode!=='stock'&&handoffAt&&!rows.some(r=>r.step_key==='production_shipping'))rows.splice(productionIndex>=0?productionIndex+1:0,0,{step_key:'production_shipping',started_at:handoffAt,completed_at:handoffAt,deadline_at:null});const proof=order?proofRecord(order):null,proofHtml=order&&proofApplies(order)?'<article class="timeline-item '+(proof?'done':'current proof-pending')+'"><i></i><div><b>签收证明</b>'+(proof?'<span>'+fmt(proof.created_at)+'</span>':'')+'</div></article>':'',repairHtml=corrupted?'<div class="flow-repair"><b>检测到历史流程重复，订单已停止继续推进</b><span>请恢复到最后一个有效步骤后重新操作。</span>'+(profile?.role==='follower'?'<button id="repairFlow" class="rollback">修复异常流程</button>':'<span>请联系跟单处理。</span>')+'</div>':'';box.innerHTML=(hasFutureRows?'<div class="flow-repair"><b>检测到超出当前进度或不属于本次路线的历史记录</b><span>异常记录已隔离，不参与单号显示和阶段判断；原始记录保留待核实。</span></div>':'')+repairHtml+rows.map((row,index)=>'<article class="timeline-item '+(row.completed_at?'done':'current')+'"><i></i><div><b>'+esc(STEP_LABELS[row.step_key]||row.step_key)+'</b>'+(trackingNumberFromNote(row.note)?'<span class="timeline-tracking">单号：'+esc(trackingNumberFromNote(row.note))+'</span>':'')+'<span>'+fmt(row.started_at)+'</span>'+'</div></article>').join('')+proofHtml;if(corrupted){const advance=$('#advance');if(advance)advance.disabled=true;box.querySelector('#repairFlow')?.addEventListener('click',async e=>{if(!confirm('将删除错误跳出的后续节点，并恢复到最后一个有效步骤。确定修复吗？'))return;e.currentTarget.disabled=true;try{await repairOrderFlow(order,rawRows);$('#detail')?.close();await refresh()}catch(x){e.currentTarget.disabled=false;alert('修复失败：'+x.message)}})}}catch(e){box.innerHTML='<p class="timeline-empty">步骤记录加载失败：'+esc(e.message)+'</p>'}}
function mountLegacyOrderProductImages(box,urls){
 const group=document.createElement('section');
 group.className='q-shopify-images';
 const heading=document.createElement('h4');
 heading.textContent='产品图片';
 group.append(heading);
 appendShopifyImages(group,urls);
 box.parentElement.querySelector('.q-shopify-images')?.remove();
 box.before(group);
 return group;
}
async function loadOrderImages(orderId){
 const box=$('#orderImages');
 if(!box)return;
 const count=box.parentElement.querySelector('#imageCount');
 const order=orders.find(order=>order.id===orderId),urls=order?.shopify_image_urls,multiple=Boolean(order?.products?.length);
 let legacyGallery;
 if(multiple)void paintOrderProductImages(box.closest('.detail'),order);
 else if(urls?.length)legacyGallery=mountLegacyOrderProductImages(box,urls);
 try{
  const rows=await api('/rest/v1/order_images?order_id=eq.'+orderId+'&select=*&order=created_at');
  if(!box.isConnected)return;
  if(order&&!multiple&&rows.some(row=>String(row.object_path||'').includes('/product-image-'))){
   legacyGallery ||= mountLegacyOrderProductImages(box,urls);
   void showUploadedProductImages(legacyGallery,orderId,rows);
  }
  const proofs=rows.filter(row=>row.object_path.includes('/delivery-proof-'));
  const cards=[];
  for(const row of proofs){
   const encoded=row.object_path.split('/').map(encodeURIComponent).join('/');
   const signed=await api('/storage/v1/object/sign/order-images/'+encoded,{method:'POST',body:JSON.stringify({expiresIn:3600})});
   const url=cfg.url+'/storage/v1'+signed.signedURL;
   cards.push('<a href="'+url+'" target="_blank" rel="noopener"><img src="'+url+'" alt="'+esc(row.file_name)+'"><span>'+esc(row.file_name)+'</span></a>');
  }
  if(!box.isConnected)return;
  box.innerHTML=cards.join('')||'<p class="no-images">暂无签收证明</p>';
  if(count)count.textContent=proofs.length+' 张';
 }catch(error){if(box.isConnected)box.innerHTML='<p class="no-images">图片加载失败：'+esc(error.message)+'</p>'}
}
async function syncEditedOrderFactory(o,newFactoryName){if(!factoryFeatureReady)return;const oldName=String(o.factory_name||'').trim(),newName=String(newFactoryName||'').trim(),rows=factoryRowsForOrder(o),primary=rows.find(row=>String(row.factory_name||'').trim()===oldName)||rows[0],existing=rows.find(row=>String(row.factory_name||'').trim()===newName);if(primary){if(!newName||existing&&existing.id!==primary.id)await api('/rest/v1/order_factories?id=eq.'+primary.id,{method:'DELETE'});else if(String(primary.factory_name||'').trim()!==newName)await api('/rest/v1/order_factories?id=eq.'+primary.id,{method:'PATCH',body:JSON.stringify({factory_name:newName,updated_at:new Date().toISOString()})})}else if(newName&&o.inventory_mode!=='stock'){const active=o.current_step==='production';await api('/rest/v1/order_factories',{method:'POST',body:JSON.stringify({order_id:o.id,factory_name:newName,started_at:active?o.step_started_at:null,deadline_at:active?o.step_deadline:null})})}}
function editExisting(o){let d=$('#orderDialog');d.innerHTML=orderForm(false).replace('创建订单','编辑订单');d.showModal();d.querySelector('.x').onclick=function(){d.close()};Object.keys(o).forEach(function(k){let el=d.querySelector('[name="'+k+'"]');if(el&&o[k]!=null)el.value=k==='shipped_at'?new Date(o[k]).toISOString().slice(0,10):typeof o[k]==='boolean'?String(o[k]):o[k]});let form=d.querySelector('form');
 const blower=form.elements.blower;
 if(o.products?.length){
  blower.closest('label').remove();
  form.querySelector('.grid').insertAdjacentHTML('beforebegin',productRowsHtml(o));
 }else{
  if(o.workmanship)bindManualWorkmanship(form,o.workmanship);
  blower.value=salespersonBlowerLabel(o.blower);
  if(!blower.value){
   blower.required=false;
   blower.options[0].textContent='保留原值（'+(o.blower||'未填写')+'）';
  }
 }
 bindOrderFactoryFields(form);bindCustomerCheck(form,o.id);bindDestinationRisk(form,o);form.onsubmit=async function(e){e.preventDefault();let f=new FormData(form),payload=Object.fromEntries(f);if(!payload.blower)delete payload.blower;payload.factory_name=String(payload.factory_name||'').trim()||null;if(payload.factory_name==='茄果')payload.factory_name='茹果';payload.quantity=Number(payload.quantity);payload.needs_rendering=payload.needs_rendering==='true';if(!applyDestinationRisk(form,payload,o))return;if(dutyPrepaymentReady){payload.duty_prepaid=payload.duty_prepaid==='true';payload.duty_prepaid_note=String(payload.duty_prepaid_note||'').trim()||null}else{delete payload.duty_prepaid;delete payload.duty_prepaid_note}if(shipmentFeatureReady)payload.split_shipping=payload.split_shipping==='true';else delete payload.split_shipping;['shipping_mode','sea_region','overseas_method'].forEach(function(k){if(!payload[k])payload[k]=null});let initial=firstStep(payload);if(o.current_step===initial.key){let initialStart=new Date(payload.order_date+'T00:00:00');payload.step_started_at=initialStart.toISOString();payload.step_deadline=deadline(initial.days,initialStart)}try{form.inert=true;await api('/rest/v1/orders?id=eq.'+o.id,{method:'PATCH',body:JSON.stringify(payload)});await syncEditedOrderFactory(o,payload.factory_name);if(payload.step_started_at)await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&step_key=eq.'+o.current_step,{method:'PATCH',body:JSON.stringify({started_at:payload.step_started_at,deadline_at:payload.step_deadline})});d.close();$('#detail')?.close();await refresh()}catch(x){form.querySelector('.error').textContent=x.message}finally{form.inert=false}}}
async function showInvites(){let row=await api('/rest/v1/app_settings?key=eq.follower_invite&select=value').then(function(x){return x[0]});let businessLink=location.origin+'/?register=business',followerLink=location.origin+'/?register=follower&invite='+(row?row.value:'');let d=$('#manage');let users=profiles.map(function(p){let fixed=p.email?.toLowerCase()==='505863160@qq.com';return '<div class="user-role-row"><span><b>'+esc(p.email)+'</b><small>'+(fixed?'主管账号，权限固定':p.role==='follower'?'当前：跟单':'当前：业务员')+'</small></span>'+(fixed?'<strong>主管</strong>':'<select data-role="'+p.id+'" data-email="'+esc(p.email)+'" data-original="'+p.role+'"><option value="business" '+(p.role==='business'?'selected':'')+'>业务员</option><option value="follower" '+(p.role==='follower'?'selected':'')+'>跟单</option></select>')+'</div>'}).join('');d.innerHTML='<div class="detail"><button class="x">×</button><h2>用户管理</h2><label>业务员注册链接<input readonly value="'+businessLink+'"></label><label>跟单邀请链接（请勿公开）<input readonly value="'+followerLink+'"></label><p>点击输入框即可复制。只有主管可以分配账号权限。</p><div id="roleStatus" class="role-status"></div><div class="user-role-list">'+users+'</div></div>';d.showModal();d.querySelector('.x').onclick=function(){d.close()};d.querySelectorAll('input[readonly]').forEach(function(i){i.onclick=function(){i.select();navigator.clipboard.writeText(i.value)}});d.querySelectorAll('[data-role]').forEach(function(s){s.onchange=async function(){let previous=s.dataset.original,status=d.querySelector('#roleStatus');s.disabled=true;status.textContent='正在保存...';try{await api('/rest/v1/rpc/set_user_role',{method:'POST',body:JSON.stringify({target_user_id:s.dataset.role,target_role:s.value})});let p=profiles.find(x=>x.id===s.dataset.role);if(p)p.role=s.value;s.dataset.original=s.value;status.textContent=s.dataset.email+' 已设置为'+(s.value==='follower'?'跟单':'业务员')}catch(e){s.value=previous;status.textContent='保存失败：'+e.message}finally{s.disabled=false}}})}
function sessionExpiresSoon(bufferSeconds=120){if(!session)return false;let expires=Number(session.expires_at||0);if(!expires&&session.access_token)try{expires=Number(JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp||0)}catch{}return !expires||expires-Math.floor(Date.now()/1000)<=bufferSeconds}
async function bootHome(nextConfig){nextConfig=normalizeRuntimeConfig(nextConfig);const backendChanged=!!cfg.url&&(cfg.url!==nextConfig.url||cfg.backend!==nextConfig.backend);cfg=nextConfig;localStorage.setItem('cp_config',JSON.stringify(cfg));startVersionWatch();if(session){if(backendChanged||sessionExpiresSoon())await renewSession();else saveSession(session)}return refresh()}
async function fetchRuntimeConfig(force=false){if(!force&&window.__cpConfigPromise){const pending=window.__cpConfigPromise;window.__cpConfigPromise=null;return normalizeRuntimeConfig(await pending)}const response=await fetch('/api/config?t='+Date.now(),{cache:'no-store'});if(!response.ok)throw Error('系统配置读取失败');return normalizeRuntimeConfig(await response.json())}
if(hydrateCachedHome()||session)render();
async function bootCurrentBackend(){const immediate=cfg.backend==='tencent-v1'?cfg:{url:location.origin,key:'local',backend:'tencent-v1'};try{return await bootHome(immediate)}catch(error){return bootHome(await fetchRuntimeConfig())}}
const homeBoot=bootCurrentBackend().catch(error=>{if(!orders.length){ordersReady=false;ordersLoadError=error?.message||'订单读取失败'}render()});

const baseShipmentAction=openShipmentAction;
openShipmentAction=async function(o,rowId,detailDialog){const row=shipmentRecords.find(item=>item.id===rowId);if(!row||!['ocean_tracking','last_mile_tracking'].includes(row.current_step))return baseShipmentAction(o,rowId,detailDialog);const next=nextStep(row,row.current_step),field=shipmentTrackingField(row),today=new Date().toISOString().slice(0,10),d=$('#orderDialog');d.innerHTML=`<form id="shipmentNumberStageForm"><button class="x" type="button">×</button><p class="kicker">BATCH · ${esc(row.batch_name)}</p><h2>${esc(STEP_LABELS[row.current_step])}</h2><p class="form-note">保存单号后将立即进入“${esc(STEP_LABELS[next.key])}”，并从操作日期开始该阶段计时。</p><label>单号 *<input name="tracking_no" required autofocus></label><label>操作日期 *<input name="operation_date" type="date" value="${today}" required></label><p class="error"></p><button class="primary">保存单号并进入下一步</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async event=>{event.preventDefault();try{const values=new FormData(form),number=String(values.get('tracking_no')||'').trim(),at=operationDateValue(values.get('operation_date'));if(!number)throw Error('请填写单号');const due=deadline(next.days,new Date(at));await api('/rest/v1/order_shipments?id=eq.'+row.id,{method:'PATCH',body:JSON.stringify({[field]:number,current_step:next.key,step_started_at:at,step_deadline:due,updated_at:new Date().toISOString()})});await Promise.all([api('/rest/v1/order_shipment_events?shipment_id=eq.'+row.id+'&completed_at=is.null&step_key=eq.'+row.current_step,{method:'PATCH',body:JSON.stringify({completed_at:at,completed_by:session.user.id,note:TRACKING_NOTE_PREFIX+number})}),api('/rest/v1/order_shipment_events',{method:'POST',body:JSON.stringify({shipment_id:row.id,step_key:next.key,started_at:at,deadline_at:due})})]);await syncParentFromShipments(o.id);d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(error){form.querySelector('.error').textContent=error.message}}};

// “填写单号”是运输阶段的兼容子状态，不再向数据库写入旧页面不认识的新步骤值。
const baseDetailHtmlCompat=detailHtml;
detailHtml=function(o){let html=baseDetailHtmlCompat(o),flow=flowFor(o),stable=stableStepKey(o.current_step),pos=Math.max(0,flow.indexOf(stable)),pct=flow.length>1?Math.round(pos/(flow.length-1)*100):100,label=esc(displayStepLabel(o));html=html.replace(/(<div class="progress"><div style="width:)\d+(%")/,'$1'+pct+'$2').replace(/(<div class="progress-labels"><span>.*?<\/span><b>).*?(<\/b>)/,'$1'+pct+'% · '+label+'$2').replace(/(<dt>当前步骤<\/dt><dd>).*?(<\/dd>)/,'$1'+label+'$2');if(displayStepKey(o)==='ocean_tracking')html=html.replace('确认完成当前步骤','填写海运单号并进入海上运输');if(displayStepKey(o)==='last_mile_tracking')html=html.replace('确认完成当前步骤','填写约车单号并进入目的地派送');return html};

const baseLoadOrderTimelineCompat=loadOrderTimeline;
loadOrderTimeline=async function(orderId){await baseLoadOrderTimelineCompat(orderId);const order=orders.find(row=>row.id===orderId),current=$('#orderTimeline .timeline-item.current:not(.proof-pending) b');if(order&&current)current.textContent=displayStepLabel(order)};

async function saveVirtualTrackingStage(o,number,occurredAt){if(stageTransitionBusy)throw Error('正在处理当前步骤，请勿重复点击');stageTransitionBusy=true;try{const stable=stableStepKey(o.current_step),days=stable==='ocean_transit'?oceanTransitDays(o):7,due=deadline(days,new Date(occurredAt)),[latest]=await api('/rest/v1/orders?id=eq.'+o.id+'&select=current_step');if(!latest)throw Error('订单不存在或已被删除');if(![o.current_step,stable].includes(latest.current_step)){await refresh();throw Error('订单已在其他页面推进，已自动刷新，请按最新步骤操作')}let active=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=id,step_key,note');if(active.length!==1||![o.current_step,stable].includes(active[0].step_key))throw Error('当前流程记录不一致，系统已停止保存');await Promise.all([api('/rest/v1/orders?id=eq.'+o.id+'&current_step=eq.'+latest.current_step,{method:'PATCH',body:JSON.stringify({current_step:stable,step_started_at:occurredAt,step_deadline:due,updated_at:new Date().toISOString()})}),api('/rest/v1/order_events?id=eq.'+active[0].id,{method:'PATCH',body:JSON.stringify({step_key:stable,started_at:occurredAt,deadline_at:due,note:trackingNoteWithMetadata(number,active[0].note)})})]);const [verified]=await api('/rest/v1/orders?id=eq.'+o.id+'&select=current_step,step_started_at,step_deadline'),open=await api('/rest/v1/order_events?order_id=eq.'+o.id+'&completed_at=is.null&select=step_key,note');if(verified?.current_step!==stable||open.length!==1||open[0].step_key!==stable||trackingNumberFromNote(open[0].note)!==number)throw Error('单号保存后校验失败，请刷新后重试')}finally{stageTransitionBusy=false}}

const baseStageCompletionCompat=openStageCompletion;
openStageCompletion=function(o,detailDialog){const display=displayStepKey(o);if(!['ocean_tracking','last_mile_tracking'].includes(display))return baseStageCompletionCompat(o,detailDialog);const stable=stableStepKey(o.current_step),destination=stable==='ocean_transit'?'海上运输':'目的地派送',fieldLabel=display==='ocean_tracking'?'海运单号':'约车单号',today=new Date().toISOString().slice(0,10),d=$('#orderDialog');d.innerHTML=`<form id="stageDateForm"><button class="x" type="button">×</button><p class="kicker">STAGE ACTION</p><h2>填写“${fieldLabel}”并进入${destination}</h2><p class="form-note">保存后立即进入“${destination}”，并从操作日期开始该阶段计时。</p><div class="grid"><label>${fieldLabel} *<input name="stage_tracking_no" required autofocus></label><label>操作日期 *<input name="operation_date" type="date" value="${today}" required></label></div><p class="error"></p><button class="primary">保存单号并进入${destination}</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async event=>{event.preventDefault();try{const values=new FormData(form),number=String(values.get('stage_tracking_no')||'').trim(),at=operationDateValue(values.get('operation_date'));if(!number)throw Error('请填写'+fieldLabel);await saveVirtualTrackingStage(o,number,at);d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(error){form.querySelector('.error').textContent=error.message}}};

openShipmentAction=async function(o,rowId,detailDialog){const row=shipmentRecords.find(item=>item.id===rowId);if(!row)return;const display=displayStepKey(row);if(!['ocean_tracking','last_mile_tracking'].includes(display))return baseShipmentAction(o,rowId,detailDialog);const stable=stableStepKey(row.current_step),field=stable==='ocean_transit'?'ocean_tracking_no':'last_mile_tracking_no',destination=stable==='ocean_transit'?'海上运输':'目的地派送',fieldLabel=display==='ocean_tracking'?'海运单号':'约车单号',today=new Date().toISOString().slice(0,10),d=$('#orderDialog');d.innerHTML=`<form id="shipmentNumberStageForm"><button class="x" type="button">×</button><p class="kicker">BATCH · ${esc(row.batch_name)}</p><h2>填写${fieldLabel}并进入${destination}</h2><p class="form-note">保存后立即进入“${destination}”，并从操作日期开始该阶段计时。</p><label>${fieldLabel} *<input name="tracking_no" required autofocus></label><label>操作日期 *<input name="operation_date" type="date" value="${today}" required></label><p class="error"></p><button class="primary">保存单号并进入${destination}</button></form>`;d.showModal();const form=d.querySelector('form');d.querySelector('.x').onclick=()=>d.close();form.onsubmit=async event=>{event.preventDefault();try{const values=new FormData(form),number=String(values.get('tracking_no')||'').trim(),at=operationDateValue(values.get('operation_date'));if(!number)throw Error('请填写'+fieldLabel);const due=deadline(stable==='ocean_transit'?oceanTransitDays(row):7,new Date(at));await Promise.all([api('/rest/v1/order_shipments?id=eq.'+row.id+'&current_step=eq.'+row.current_step,{method:'PATCH',body:JSON.stringify({[field]:number,current_step:stable,step_started_at:at,step_deadline:due,updated_at:new Date().toISOString()})}),api('/rest/v1/order_shipment_events?shipment_id=eq.'+row.id+'&completed_at=is.null&step_key=eq.'+row.current_step,{method:'PATCH',body:JSON.stringify({step_key:stable,started_at:at,deadline_at:due,note:TRACKING_NOTE_PREFIX+number})})]);await syncParentFromShipments(o.id);d.close();detailDialog.close();await refresh();reopenUpdatedOrder(o.id)}catch(error){form.querySelector('.error').textContent=error.message}}};

function renderFinanceHome(){
 const root=$('#app'),userId=session.user.id;
 if(root.querySelector('[data-finance-page]')&&root.dataset.financeUser===userId)return;
 root.dataset.financeUser=userId;
 const supervisorSession=storedSupervisorSession();
 mountFinanceOrders(root,{api,loadProductImages:paintOrderProductImages,exitLabel:supervisorSession?'返回主管账号':'退出',onExit:()=>{
  if(supervisorSession){void returnToSupervisor();return}
  clearSession();profile=null;orders=[];render();
 }});
}

async function showInvitesSecure(){
 const rows=await api('/rest/v1/app_settings?key=in.(business_invite,follower_invite)&select=key,value'),settings=Object.fromEntries(rows.map(row=>[row.key,row.value])),businessLink=location.origin+'/?register=business&invite='+(settings.business_invite||''),followerLink=location.origin+'/?register=follower&invite='+(settings.follower_invite||''),protectedEmails=new Set([SUPERVISOR_EMAIL,'2548462886@qq.com','1544264271@qq.com']),d=$('#manage');
 const users=profiles.slice().sort((a,b)=>Boolean(a.disabled_at)-Boolean(b.disabled_at)||String(a.email).localeCompare(String(b.email))).map(p=>{const email=String(p.email||'').toLowerCase(),fixed=protectedEmails.has(email),active=!p.disabled_at,label=email===SUPERVISOR_EMAIL?'主管账号，权限固定':email==='2548462886@qq.com'?'ICEY · 指定跟单':email==='1544264271@qq.com'?'秦枝 · 指定跟单':active?(p.role==='finance'?'当前：财务':p.role==='follower'?'当前：跟单':'当前：业务员'):'已停用，所有登录会话已失效';return '<div class="user-role-row '+(active?'':'disabled')+'">'+(fixed||!active?'':'<input class="user-select" type="checkbox" data-user-select="'+p.id+'">')+'<span><b>'+esc(p.email)+'</b><small>'+label+'</small></span>'+(fixed?'<strong>'+(email===SUPERVISOR_EMAIL?'主管':'指定跟单')+'</strong>':'<select data-role="'+p.id+'" data-email="'+esc(p.email)+'" data-original="'+p.role+'" '+(active?'':'disabled')+'><option value="business" '+(p.role==='business'?'selected':'')+'>业务员</option><option value="follower" '+(p.role==='follower'?'selected':'')+'>跟单</option>'+(p.role==='finance'?'<option value="finance" selected>财务</option>':'')+'</select><button type="button" class="account-toggle '+(active?'danger':'')+'" data-user-active="'+p.id+'" data-next-active="'+String(!active)+'">'+(active?'停用':'恢复')+'</button>')+'</div>'}).join('');
 d.innerHTML='<div class="detail"><button class="x">×</button><h2>用户管理</h2><label>业务员邀请链接<input readonly value="'+businessLink+'"></label><label>跟单邀请链接（请勿公开）<input readonly value="'+followerLink+'"></label><p>主站已关闭公开注册，只有以上邀请链接可以创建内部账号。陌生账号请勾选后批量停用。</p><form class="finance-account-form"><h3>新增财务账号</h3><div class="grid"><label>邮箱<input name="email" type="email" required maxlength="254"></label><label>密码<input name="password" type="password" required minlength="6" maxlength="4096" autocomplete="new-password"></label></div><p role="status"></p><button type="submit" class="primary">创建财务账号</button></form><div class="user-bulk-actions"><button type="button" class="danger" id="disableSelectedUsers" disabled>停用选中账号</button></div><div id="roleStatus" class="role-status"></div><div class="user-role-list">'+users+'</div></div>';d.showModal();d.querySelector('.x').onclick=()=>d.close();
 const financeForm=d.querySelector('.finance-account-form');
 financeForm.onsubmit=async event=>{
  event.preventDefault();const submit=financeForm.querySelector('button'),message=financeForm.querySelector('p');
  if(submit.disabled)return;submit.disabled=true;message.textContent='';
  try{
   const payload=Object.fromEntries(new FormData(financeForm));
   const created=await api('/rest/v1/rpc/create_finance_account',{method:'POST',body:JSON.stringify(payload)});
   financeForm.reset();d.close();await refresh();await showInvitesSecure();
   d.querySelector('.finance-account-form p').textContent='已创建财务账号 '+created.email;
  }catch(error){message.textContent=error.message||'创建失败'}finally{submit.disabled=false}
 };
 d.querySelectorAll('input[readonly]').forEach(input=>input.onclick=()=>{input.select();navigator.clipboard.writeText(input.value)});
 const selected=()=>[...d.querySelectorAll('[data-user-select]:checked')].map(input=>input.dataset.userSelect);d.querySelectorAll('[data-user-select]').forEach(input=>input.onchange=()=>{d.querySelector('#disableSelectedUsers').disabled=!selected().length});
 d.querySelector('#disableSelectedUsers').onclick=async function(){const ids=selected();if(!ids.length||!confirm('确定停用选中的 '+ids.length+' 个账号吗？这些账号会立即退出，但历史数据会保留。'))return;this.disabled=true;try{await Promise.all(ids.map(id=>api('/rest/v1/rpc/set_user_active',{method:'POST',body:JSON.stringify({target_user_id:id,active:false})})));await refresh();await showInvitesSecure()}catch(error){d.querySelector('#roleStatus').textContent='停用失败：'+error.message;this.disabled=false}};
 d.querySelectorAll('[data-user-active]').forEach(button=>button.onclick=async function(){const active=this.dataset.nextActive==='true';if(!active&&!confirm('确定停用该账号吗？账号会立即退出。'))return;this.disabled=true;try{await api('/rest/v1/rpc/set_user_active',{method:'POST',body:JSON.stringify({target_user_id:this.dataset.userActive,active})});await refresh();await showInvitesSecure()}catch(error){d.querySelector('#roleStatus').textContent='操作失败：'+error.message;this.disabled=false}});
 d.querySelectorAll('[data-role]').forEach(select=>select.onchange=async function(){const previous=this.dataset.original,status=d.querySelector('#roleStatus');this.disabled=true;status.textContent='正在保存...';try{await api('/rest/v1/rpc/set_user_role',{method:'POST',body:JSON.stringify({target_user_id:this.dataset.role,target_role:this.value})});const target=profiles.find(row=>row.id===this.dataset.role);if(target)target.role=this.value;this.dataset.original=this.value;status.textContent=this.dataset.email+' 已设置为'+(this.value==='follower'?'跟单':'业务员')}catch(error){this.value=previous;status.textContent='保存失败：'+error.message}finally{this.disabled=false}})
 profiles.filter(target=>!target.disabled_at&&String(target.email||'').toLowerCase()!==SUPERVISOR_EMAIL).forEach(target=>{const row=[...d.querySelectorAll('.user-role-row')].find(item=>item.querySelector('b')?.textContent===target.email);if(!row)return;const button=document.createElement('button');button.type='button';button.className='account-login';button.textContent='登录为此账号';button.onclick=async()=>{if(!confirm('切换为 '+target.email+' 登录？可随时返回主管账号。'))return;button.disabled=true;button.textContent='正在切换…';try{d.close();await impersonateUser(target.id,target.email)}catch(error){d.showModal();button.disabled=false;button.textContent='登录为此账号';d.querySelector('#roleStatus').textContent='切换失败：'+error.message}};row.append(button)})
}

async function loadAfterSalesOrderContext(container,orderId,valid){
 const [order]=await api('/rest/v1/orders?id=eq.'+encodeURIComponent(orderId)+'&select=*');
 if(!valid())return;
 if(!order||order.deleted_at)throw Error('订单不存在或已删除');
 const fields=[
  ['订单号',order.order_no],['下单日期',order.order_date],['当前流程',displayStepLabel(order)],
  ['负责业务员',order.business_name],['工厂',factoryDisplay(order)],['货代',order.forwarder_name],
  ['运输方式',salespersonShippingLabel(order.shipping_mode)],['客户信息',order.customer_info],
  ['订单备注',order.abnormal_note]
 ];
 const products=productRowsHtml(order);
 const values=items=>items.map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+(esc(value??'')||'—')+'</dd></div>').join('');
 const legacy=products?'':'<h4>产品明细</h4><dl>'+values([
  ['产品名称',order.product_name],['尺寸',order.size],['数量',order.quantity],
  ['风机／气泵',order.blower],['下单要求',order.requirements]
 ])+'</dl><div class="q-shopify-images" data-legacy-product-images></div>';
 const tracking=trackingEntries(order).map(entry=>entry.number).filter(Boolean);
 if(tracking.length)fields.push(['物流单号',[...new Set(tracking)].join(' · ')]);
 container.innerHTML='<h3>关联订单</h3><dl>'+values(fields)+'</dl>'+(products||legacy);
 if(products)void paintOrderProductImages(container,order);
 else {
  const images=container.querySelector('[data-legacy-product-images]');
  appendShopifyImages(images,order.shopify_image_urls);
  void showUploadedProductImages(images,order.id);
 }
}
function openIssueOrder(orderId,issueId){const order=orders.find(row=>row.id===orderId);if(!order){alert("订单暂不可用，请刷新后重试");return}monthFilter="";redDelayCauseFilter="all";workflowStepFilter="all";dutyPrepaidFilter="all";forwarderPaidFilter="all";partnerFilter="all";factoryFilter="all";businessFilter="all";alertFilter="all";statusFilter=order.current_step==="completed"?"delivered":order.current_step==="business_placed"?"business_placed":"active";searchQuery=String(order.order_no||"");currentPage=1;render();const card=[...document.querySelectorAll(".order-card[data-order]")].find(node=>node.dataset.order===orderId);if(card){$("#detail").dataset.issueFocus=issueId||"";(card.querySelector('[data-order-view="detail"]')||card).click()}else alert("订单暂不可用，请刷新后重试")}

function renderForwarderVolumeRange(page,meta,range,handoffs){const rows=forwarderAnalysisRows(meta,range,handoffs),table=page.querySelector('.forwarder-analysis-table'),fmt=value=>value.toFixed(1).replace(/\.0$/,'')+'%';table.querySelector('tbody').innerHTML=rows.map(row=>`<tr><th>${esc(row.name)}</th><td>${row.total}</td><td><span class="analysis-rate"><i style="width:${Math.min(100,row.share)}%"></i></span><b>${fmt(row.share)}</b></td><td>${row.abnormal}</td><td class="${row.rate>=20?'risk-high':row.rate>0?'risk-medium':''}">${fmt(row.rate)}</td></tr>`).join('');table.closest('.analysis-card').querySelector('.analysis-card-head span').textContent='共统计 '+rows.reduce((sum,row)=>sum+row.total,0)+' 次货代订单归属'}
