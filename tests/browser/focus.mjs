// 原生窗口的提问编辑、文件核对、活跃会话、表格、定位与防误关。使用临时资料及本机假接口，页面内截获复制，不读写系统剪贴板。
import assert from 'node:assert/strict';
import { pause } from './chromium.mjs';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../fake.mjs';
import { openWindow } from './window.mjs';

const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
const home = 'chrome://islet/newtab/claude';
const w = await openWindow({ size: [1360,830], page: home, args: ['--islet-test-reminders'] });
try {
  const target = (await w.send('Target.getTargets')).targetInfos.find(page => page.url === home);
  const { sessionId } = await w.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const send = (method, params) => w.send(method, params, sessionId);
  const run = (fn, ...args) => w.run('islet/newtab',fn,...args);
  const ready = (fn, label) => w.until(() => run(fn),label,12000);
  const click = selector => run(s => document.querySelector(s).click(),selector);
  async function settle() {
    await run(async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a => a.playState==='running' && a.effect.getTiming().iterations===1).map(a=>a.finished));
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    });
  }
  const shot = async name => { if (folder) { await settle(); await w.shot(join(folder,name+'.png')); } };
  await ready(()=>!!document.querySelector('.islet-compose textarea'), '新建页');
  const project = w.user.at('MyProject/my-blog');
  const key = async (key, code, virtual) => {
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:virtual});
  };
  const mouse = (type,x,y) => send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:type==='mouseMoved'?0:1});
  const outside = async () => { await mouse('mousePressed',9,10);await mouse('mouseReleased',9,10); };
  const dragOut = async selector => {
    const [x,y]=await run(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return [r.x+14,r.y+12]},selector);
    await mouse('mousePressed',x,y);await mouse('mouseMoved',9,y);await mouse('mouseReleased',9,y);
  };
  const log=w.user.at('.claude/projects',project.replace(/[^a-zA-Z0-9]/g,'-'),w.chats.page+'.jsonl');
  const table='### 翻页检查\n\n页码和偏移量已对齐，下面是本次检查的结果。\n\n| 页码 | 起始位置 | 最后一条 | 结果 |\n| --- | ---: | ---: | --- |\n| 第 1 页 | 0 | 第 20 条 | 正常 |\n| 第 2 页 | 20 | 第 40 条 | 正常 |\n| 第 3 页 | 40 | 第 56 条 | 已到末页 |\n\n> 接下来需确认是否运行测试。';
  appendFileSync(log,JSON.stringify({type:'assistant',sessionId:w.chats.page,message:{role:'assistant',content:table}})+'\n');
  await click('.islet-recent-actions button');await ready(()=>document.querySelectorAll('.islet-answer-table tbody tr').length===3,'速览表格');
  await shot('table');await dragOut('.islet-answer-text p');
  assert.ok(await run(()=>!!document.querySelector('.islet-peek[open]')));
  await click('.islet-format button:last-child');await ready(()=>!!document.querySelector('.islet-peek-raw'),'原文');
  assert.equal(await run(()=>document.querySelector('.islet-peek-raw').textContent),table);
  await shot('raw');await outside();await ready(()=>!document.querySelector('.islet-peek[open]'),'点遮罩关闭');
  console.log('通过 Markdown 表格和原文一致，拖出保留，单击遮罩关闭');

  const paths=['src/pages/Posts.tsx','src/pages/archive/Posts.tsx','src/pages/Pagination.tsx'];
  const next='src/components/Pagination.tsx';
  for(const part of ['src/pages/archive','src/components'])mkdirSync(join(project,part),{recursive:true});
  for(const name of paths)writeFileSync(join(project,name),'// example\n'.repeat(160));
  const prompt='请对照截图检查文章列表。\n\n先看三个位置。\n1. 标题与封面左侧是否对齐。\n2. 标签换行后有没有挡住日期。\n3. 翻页后，焦点是否回到第一篇标题。\n\n请保留现有配色。';
  await run(()=>document.querySelector('.islet-compose textarea').focus());await send('Input.insertText',{text:prompt});
  await click('.islet-ref-open');await ready(()=>document.querySelectorAll('.islet-ref-results button').length===3,'引用列表');
  for(const name of paths)await click(`.islet-ref-results [aria-label="${name}"]`);
  await click('.islet-ref-insert');await ready(()=>document.querySelectorAll('.islet-ref-tray .islet-ref-name').length===3,'三个文件');
  await run(()=>{window.copied=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async path=>window.copied.push(path)}})});
  await click('.islet-ref-name');await ready(()=>!!document.querySelector('.islet-ref-reveal:enabled'),'文件信息');await shot('refs');
  await click('.islet-ref-copy');assert.deepEqual(await run(()=>window.copied),[paths[0]]);
  await key('ArrowRight','ArrowRight',39);await ready(()=>document.querySelector('.islet-ref-path b')?.textContent==='src/pages/archive/Posts.tsx','同名引用');
  await click('.islet-ref-reveal');await w.until(()=>existsSync(w.user.at('opened')),'模拟访达定位');
  assert.equal(readFileSync(w.user.at('opened'),'utf8').trim(),'-R '+join(project,paths[1]));
  await click('.islet-ref-close');renameSync(join(project,paths[2]),join(project,next));
  await click(`.islet-ref-name[title="${paths[2]}"]`);await ready(()=>!!document.querySelector('.islet-ref-replace'),'检测到文件失效');
  await shot('missing');await click('.islet-ref-replace');await ready(()=>!!document.querySelector('.islet-ref-results button:enabled'),'新路径可选');
  await click('.islet-ref-insert');await ready(()=>!document.querySelector('.islet-ref-picker,.islet-ref-chip[data-missing]'),'替换完成');
  const refs=()=>run(()=>Array.from(document.querySelectorAll('.islet-ref-tray .islet-ref-chip'),el=>el.title));
  assert.deepEqual(await refs(),[paths[0],paths[1],next]);
  console.log('通过 核对同名引用，复制和访达仅选中目标，重新选择只改失效项');

  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector',{nodeId:root.nodeId,selector:'input[type=file]'});
  await send('DOM.setFileInputFiles',{nodeId,files:[join(ROOT,'design/v8/frames/newtab.png')]});
  await ready(()=>!!document.querySelector('.islet-preview') && !!document.querySelector('.islet-expand:enabled'),'附件与长文');
  await run(()=>{const el=document.querySelector('textarea');el.focus();el.setSelectionRange(2,6);});await shot('editor');
  await click('.islet-expand');await ready(()=>!!document.querySelector('.islet-expanded-editor[open]'),'展开编辑');
  assert.deepEqual(await run(()=>[document.activeElement.selectionStart,document.activeElement.selectionEnd,document.querySelectorAll('.islet-editor-files [data-kind]').length]),[2,6,4]);
  await shot('expanded');await dragOut('.islet-expanded-editor textarea');assert.ok(await run(()=>!!document.querySelector('.islet-expanded-editor[open]')));
  await run(()=>{const el=document.querySelector('textarea');el.focus();el.setSelectionRange(el.value.length,el.value.length);});
  await send('Input.insertText',{text:'\n补充说明 @my-blog'});await key('Escape','Escape',27);
  await ready(()=>!document.querySelector('dialog[open]'),'收回编辑');
  assert.equal(await run(()=>document.activeElement.value),prompt+'\n补充说明 @my-blog');
  assert.deepEqual(await refs(),[paths[0],paths[1],next]);assert.equal(w.proxy.requests.length,0);
  console.log('通过 展开选区、单击与拖选、引用图片、写入 @、Esc 收回原稿，未自动发送');
  await click('.islet-preview');await ready(()=>!!document.querySelector('.iv-stage'),'预览图片');await settle();
  await key('1','Digit1',49);await ready(()=>!!document.querySelector('.iv-map'),'小地图');await settle();
  const [mx,my]=await run(()=>{
    const stage=document.querySelector('.iv-stage');const observer=new MutationObserver(()=>{
      const ring=stage.querySelector('.iv-map-pulse[data-phase=arrival]');if(!ring)return;
      const box=ring.getBoundingClientRect(),photo=stage.querySelector('img').getBoundingClientRect(),x=Number(ring.dataset.x),y=Number(ring.dataset.y);
      const a=ring.getAnimations()[0];if(a){a.pause();a.currentTime=146;}
      window.arrival={x,y,duration:a?.effect.getTiming().duration,dx:box.x+box.width/2-photo.x-x*photo.width,dy:box.y+box.height/2-photo.y-y*photo.height};observer.disconnect();
    });observer.observe(stage,{subtree:true,childList:true,attributes:true,attributeFilter:['data-phase']});
    const box=stage.querySelector('.iv-map').getBoundingClientRect();return [box.x+box.width*.642,box.y+box.height*.24];
  });
  await mouse('mousePressed',mx,my);await mouse('mouseReleased',mx,my);await ready(()=>!!window.arrival,'落点提示');
  const arrival=await run(()=>window.arrival);assert.ok(Math.abs(arrival.dx)<1&&Math.abs(arrival.dy)<1&&arrival.duration===390,JSON.stringify(arrival));
  await shot('map');await dragOut('.iv-stage');assert.ok(await run(()=>!!document.querySelector('.islet-image-viewer[open]')));
  await outside();await ready(()=>!document.querySelector('dialog[open]'),'关闭图片');
  console.log('通过 小地图真实落点、390 毫秒细环、拖出保留图片及单击关闭');

  const watch=w.user.watch(), screens=[];
  try {
    for(const [chat,word] of [[w.chats.vite,'构建通过'],[w.chats.page,'0 开始计算']]){
      const reply=await w.user.ask({op:'openChat',chat});assert.equal(reply.type,'done');
      const screen=w.user.attach(chat);screens.push(screen);await screen.until(word);
      screen.type('RUN:echo test > should-not-execute:END');await pause(300);screen.type('\r');
      await watch.until(s=>s.sessions.some(item=>item.chat===chat&&item.activity==='waiting'),'待确认');
    }
    await ready(()=>document.querySelectorAll('.islet-active-pages button[aria-pressed]').length===2,'两个活跃任务');
    await run(()=>{document.querySelector('.islet-active-card').focus();document.querySelector('.islet-active').scrollIntoView({block:'center'})});
    const current=()=>run(()=>document.querySelector('.islet-active-card').dataset.chat);
    const first=await current();await key('ArrowRight','ArrowRight',39);await w.until(async()=>await current()!==first,'切换活动卡');
    const second=await current();await shot('active');await click('.islet-active-peek');await ready(()=>!!document.querySelector('.islet-peek[open]'),'速览活跃任务');
    await click('.islet-peek header > button');await click('.islet-active-open');
    await w.until(async()=>(await w.send('Target.getTargets')).targetInfos.some(t=>t.url.endsWith('claude/'+second)),'打开同一项');
    assert.equal(await run(()=>document.querySelector('textarea').value),prompt+'\n补充说明 @my-blog');
    assert.equal(watch.all.at(-1).sessions.filter(item=>item.activity==='waiting').length,2);
    for (const project of ['my-blog','shop-web']) assert.ok(!existsSync(w.user.at('MyProject',project,'should-not-execute')));
    console.log('通过 两个真实 CLI 待确认任务之间切换，原稿未丢，命令均未审批');
  } finally { for(const screen of screens)screen.close();watch.close(); }
} finally {await w.close()}
