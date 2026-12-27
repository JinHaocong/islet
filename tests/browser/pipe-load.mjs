// 真实的 headless Islet WebUI，使用单独创建的本机调试后台。只发只读文件名查询，不提交会话。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { sample } from '../sample.mjs';
import { daemon } from '../fake.mjs';
import { launch, pause } from './chromium.mjs';

const {user,proxy,env}=await sample();
const service=await daemon(user,env);
let browser;
async function waitUntil(check, label) {
  for (let i=0; i<160; ++i) { if(await check()) return; await pause(75); }
  throw new Error('没有等到'+label);
}
try {
  writeFileSync(user.at('MyProject/my-blog/sample.md'),'demo');
  browser=await launch({user,reuseService:true});
  const tabs=[];
  for(let i=0;i<3;i++) {
    const page=await browser.open('chrome://islet/newtab/claude',true);
    await waitUntil(()=>page.run(()=>!!document.querySelector('.islet-ref-open')),'项目引用入口');
    await page.run(()=>document.querySelector('.islet-ref-open').click());
    await waitUntil(()=>page.run(()=>!!document.querySelector('.islet-ref-results [aria-label="sample.md"]')),'示例文件');
    tabs.push(page);
  }
  // 令本测试创建的后台暂时停止读取。每页 1 MiB 以上，必须分片发送且可以取消。
  assert.equal(service.kill('SIGSTOP'),true);
  try {
    await Promise.all(tabs.map((tab,i)=>tab.run(index=>{
      const search=document.querySelector('.islet-ref-search');
      const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      setter.call(search, '临时查询'.repeat(98304)+index);
      search.dispatchEvent(new Event('input',{bubbles:true}));
    },i)));
    await waitUntil(async()=>(await Promise.all(tabs.map(tab=>tab.run(()=>!!document.querySelector('.islet-ref-empty'))))).every(Boolean),'三个页面开始查询');
    // 让页面的查询防抖定时器触发，终止其中一个在等待写入的页面。
    await Promise.all(tabs.map(tab=>tab.run(()=>new Promise(resolve=>setTimeout(resolve,250)))));
    await tabs[1].close();
    assert.equal(await tabs[0].run(()=>!!document.querySelector('.islet-ref-picker')),true);
  } finally { service.kill('SIGCONT'); }
  for(const tab of [tabs[0],tabs[2]]) {
    await waitUntil(()=>tab.run(()=>document.querySelector('.islet-ref-empty')?.textContent.includes('没有匹配的项目文件')),'完整大帧回复');
    await tab.run(()=>document.querySelector('.islet-ref-empty button').click());
    await waitUntil(()=>tab.run(()=>!!document.querySelector('.islet-ref-results [aria-label="sample.md"]')),'取消后继续查询');
  }
  assert.equal(proxy.requests.length,0);
  console.log('通过 三个临时页面各发送超过 1 MiB 的只读查询，暂停后台时关闭其中一页，其余两页完整恢复并可继续查询');
} finally {
  try { await browser?.close(); } finally {
    if(service.exitCode===null && service.signalCode===null) {
      const closed=once(service,'close');service.kill('SIGCONT');service.kill();await closed;
    }
    proxy.close();user.remove();
  }
}
