import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('库存、物流参数和图片下载仅在登录并加载账号后渲染',()=>{
  const source=readFileSync(new URL('../app-v2.js',import.meta.url),'utf8');
  const header=source.slice(source.indexOf('<header>'),source.indexOf('</header>')+9);
  const account={user:{email:'example@example.com'}};
  const render=(session,profile)=>runInNewContext('`'+header+'`',{
    session,profile,supervisor:false,follower:false,esc:String,
    notificationBellHtml:()=>'',weeklyReportNavVisible:()=>false,cachedWeeklyNav:()=>false
  });
  for(const html of [render(null,null),render(account,null),render(null,{role:'business'})]){
    assert.doesNotMatch(html,/resource-links|库存|物流参数|图片下载|imageResource|kdocs\.cn/);
  }
  assert.match(render(null,null),/id="login"/);
  assert.match(render(account,{role:'business'}),/库存.*物流参数.*图片下载/);
});
