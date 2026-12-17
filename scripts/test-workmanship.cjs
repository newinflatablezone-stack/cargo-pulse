// Optional browser regression test. Run from the project root with playwright-core installed.
const {chromium}=require('playwright-core');
const fs=require('fs'),assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
try{
for(const mobile of [false,true]){
 const page=await browser.newPage({viewport:{width:mobile?360:1280,height:800},hasTouch:mobile,isMobile:mobile});
 page.setDefaultTimeout(3500);
 await page.route('**/*',route=>{
 const file=new URL(route.request().url()).pathname.slice(1);
 if(['order-products.js','product-name.mjs','style-v2.css','workmanship.css'].includes(file))return route.fulfill({body:fs.readFileSync(file),contentType:file.endsWith('css')?'text/css':'application/javascript'});
 return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style-v2.css"><link rel="stylesheet" href="/workmanship.css"><dialog id="orderDialog"><form id="salespersonOrderForm"><div class="grid"></div></form></dialog>'});
 });
 await page.goto('https://test.invalid/');
 await page.evaluate(async()=>{
 const {mountOrderProductEditor,bindManualWorkmanship}=await import('/order-products.js');
 window.manual=bindManualWorkmanship;
 const d=document.querySelector('dialog'); d.showModal();
 window.render=products=>{
 const f=document.querySelector('form');f.innerHTML='<div class="grid"></div>';
 mountOrderProductEditor(f,{products},{});
 };
 render(['车缝','高温'].map((x,i)=>({product_name:'城堡'+i,quantity:1,size:'3m',requirements:'红色',blower:'包风机',image_urls:['https://test.invalid/photo'],workmanship:i?x:''})));
 });
 const groups=page.locator('.workmanship-options'), buttons=groups.first().locator('button');
 const labels=['车缝','高温','车缝+高温','待工厂确认'];
 assert.deepEqual(await buttons.allTextContents(),labels);
 assert.ok(await buttons.evaluateAll(list=>list.every(b=>b.offsetHeight>=44 && b.clientWidth>=b.scrollWidth)));
 const read=draft=>page.evaluate(draft=>document.querySelector('form').readOrderProducts('t',{draft}),draft);
 await assert.rejects(()=>read(false),/做工/);
 const click=loc=>mobile?loc.tap():loc.click();
 for(let i=0;i<16;i++){
 const index=[0,2,3,1,0,0,3,0][i%8];
 await click(buttons.nth(index));
 await page.mouse.wheel(0,120);
 await page.mouse.wheel(0,-120);
 await page.keyboard.press('ArrowDown');
 await page.keyboard.press('ArrowRight');
 assert.deepEqual(await groups.locator('[aria-pressed=true]').allTextContents(),[labels[index],'高温']);
 const draft=await read(true);
 assert.deepEqual(draft.map(p=>p.workmanship),[labels[index],'高温']);
 await page.evaluate(p=>render(p),draft);
 assert.deepEqual((await read(false)).map(p=>p.workmanship),[labels[index],'高温']);
 }
 await click(page.locator('[data-add-product]'));
 assert.equal((await read(true))[2].workmanship,'');
 await click(page.locator('[data-remove-product]').last());
 await click(page.locator('[data-remove-product]').first());
 assert.deepEqual((await read(false)).map(p=>p.workmanship),['高温']);
 await page.evaluate(()=>{
 const f=document.querySelector('form');f.innerHTML='<label><select name="blower"></select></label><p class="error"></p><button type="submit">save</button>';manual(f);
 f.onsubmit=e=>{e.preventDefault();window.submitted=new FormData(f).get('workmanship')};
 });
 await click(page.locator('[type=submit]'));
 assert.equal(await page.evaluate(()=>window.submitted),undefined);
 await click(buttons.nth(2));await click(page.locator('[type=submit]'));
 assert.equal(await page.evaluate(()=>window.submitted),'车缝+高温');
 console.log(mobile?'mobile':'desktop','passed');
 await page.close();
}
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
