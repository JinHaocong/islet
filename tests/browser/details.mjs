// 原生窗口的截图圈注、引用动效和速览代码。使用临时资料及本机假接口，页面内截获复制，不读写系统剪贴板。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../fake.mjs';
import { openWindow } from './window.mjs';

const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
const home = 'chrome://islet/newtab/claude';
const w = await openWindow({ size: [1360,830], page: home });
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
  const code = 'function pageStart(page: number, size: number) {\n\treturn (page - 1) * size;\n}';
  const log = w.user.at('.claude/projects',project.replace(/[^a-zA-Z0-9]/g,'-'),w.chats.page+'.jsonl');
  const reply = text => appendFileSync(log,JSON.stringify({type:'assistant',sessionId:w.chats.page,message:{role:'assistant',content:text}})+'\n');
  reply('这里的页码从 1 开始，取数据时要换成从 0 开始的偏移量。\n```TypeScript\n'+code+'\n```');
  await run(() => {
    if (typeof navigator.clipboard?.writeText !== 'function') throw new Error('缺少剪贴板接口');
    window.copies=[];
    Object.defineProperty(navigator,'clipboard',{ value:{writeText:async text=>window.copies.push(text)} });
  });
  await click('.islet-recent-actions button'); await ready(()=>!!document.querySelector('.islet-copy-code'),'复制代码');
  await shot('code');
  await click('.islet-copy-code'); await ready(()=>!!document.querySelector('[data-copied]'),'已复制');
  assert.deepEqual(await run(()=>window.copies),[code]);
  await shot('copied');
  await click('.islet-peek header > button');
  reply('下面是较长的代码。\n```TypeScript\n' + code.repeat(8)+'\n```');
  await click('.islet-recent-actions button');await ready(()=>!!document.querySelector('.islet-code-open'),'未闭合节选');
  assert.equal(await run(()=>document.querySelectorAll('.islet-copy-code').length),0);
  await click('.islet-peek header > button');
  console.log('通过 速览完整代码、保留制表符、模拟复制成功反馈、截断时禁用复制');

  const prompt='请核对截图中圈出的灯塔和箭头指向的搜索框。';
  for (const part of ['src','tests']) {
    mkdirSync(join(project, part)); writeFileSync(join(project,part,'theme.ts'),`THEME_MARKER_${part}`);
  }
  await run(()=>document.querySelector('textarea').focus());
  await send('Input.insertText',{text:prompt});await send('Input.insertText',{text:'@'});
  await ready(()=>document.querySelectorAll('.islet-ref-results button').length===2,'引用搜索');
  for (const part of ['src','tests']) await click(`.islet-ref-results [aria-label="${part}/theme.ts"]`);
  const flight = await run(async () => {
    document.querySelector('.islet-ref-insert').click();
    await Promise.resolve();
    const badge = document.querySelector('.islet-ref-flight');
    return [badge?.textContent,badge?.getAnimations()[0]?.effect.getTiming().duration,document.activeElement.tagName,
      document.querySelectorAll('.islet-ref-tray .islet-ref-chip').length];
  });
  assert.deepEqual(flight,['+2',240,'TEXTAREA',2]);
  await ready(()=>!document.querySelector('.islet-ref-flight,[data-arrival]'),'结束动画');
  console.log('通过 两项引用合并飞入、即时返回光标和完成清理');

  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector',{nodeId:root.nodeId,selector:'input[type=file]'});
  const files=['newtab','dark-newtab'].map(n=>join(ROOT,'design/v8/frames',n+'.png'));
  const originalFile=readFileSync(files[0]);
  await send('DOM.setFileInputFiles',{nodeId,files});
  await ready(()=>document.querySelectorAll('.islet-preview').length===2,'图片载入');
  const pictures = () => run(()=>Array.from(document.querySelectorAll('.islet-preview img'),el=>el.src.split(',')[1]));
  const original = await pictures();
  async function mouse(type,x,y) {
    await send('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:type==='mouseMoved'?0:1});
  }
  async function draw(tool,from,to) {
    await click(`button[data-tool=${tool}]`);
    const box = await run(()=>document.querySelector('.iv-photo').getBoundingClientRect().toJSON());
    const coords = ([x,y]) => [box.x+x*box.width,box.y+y*box.height];
    await mouse('mousePressed',...coords(from));
    await mouse('mouseMoved',...coords(to));
    await mouse('mouseReleased',...coords(to));
  }
  async function annotate() {
    await click('.islet-preview'); await ready(()=>!!document.querySelector('.iv-stage'),'图片预览'); await settle();
    await draw('circle',[.596,.18],[.685,.394]);
    await draw('arrow',[.852,.648],[.767,.547]);
    await ready(()=>document.querySelectorAll('.iv-marks g').length===2,'画圈与箭头');
    await shot('markup');
    const [x,y] = await run(()=>{const r=document.querySelector('.iv-original').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]});
    await mouse('mousePressed',x,y);
    try { await ready(()=>!!document.querySelector('.iv-stage[data-original]'),'按住看原图'); }
    finally { await mouse('mouseReleased',x,y); }
    await ready(()=>!document.querySelector('.iv-stage[data-original]'),'松开看标注');
    await click('.iv-apply'); await ready(()=>!document.querySelector('dialog[open]') && !!document.querySelector('.islet-revert-image'),'使用标注副本');
    return pictures();
  }
  const first=await annotate();
  assert.ok(first[0]!==original[0] && first[1]===original[1]);
  await click('.islet-revert-image'); await ready(()=>!document.querySelector('.islet-copy-notice'),'恢复原图');
  assert.ok((await pictures()).every((data,i)=>data===original[i]));
  const marked=await annotate();
  assert.ok(marked[0]===first[0] && marked[1]===original[1]);
  assert.ok(originalFile.equals(readFileSync(files[0])));
  await shot('attached');
  assert.equal(w.proxy.requests.length,0);
  await click('.islet-compose button[type=submit]');
  const blocks = () => w.proxy.requests.flatMap(r=>r.message.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]));
  await w.until(()=>blocks().some(b=>b.text?.includes(prompt)),'图片和引用送达本机接口',20000);
  const received = blocks().filter(b=>b.type==='image').map(b=>b.source.data);
  assert.equal(received.length,2);
  // CLI 可能重新采样大图。核对图片的实际内容和原图上没有的两处橙色笔迹。
  function pixels(base64) {
    const input = Buffer.from(base64,'base64');
    const dimensions = execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0','pipe:0'],{input}).toString().trim();
    const rgb = execFileSync('ffmpeg',['-loglevel','error','-i','pipe:0','-vf','scale=720:450','-pix_fmt','rgb24','-frames:v','1','-f','rawvideo','pipe:1'],{input});
    let circle=0,arrow=0,light=0;
    for (let y=0; y<450; y++) for(let x=0; x<720; x++) {
      const i=3*(x+y*720);
      light += rgb[i];
      if(rgb[i]<165 || rgb[i]-rgb[i+1]<65 || rgb[i+1]-rgb[i+2]<10)continue;
      if(x>419 && x<502 && y>72 && y<190)circle++;
      if(x>539 && x<622 && y>239 && y<304)arrow++;
    }
    return {dimensions, circle, arrow, light:Math.round(light/(720*450))};
  }
  const source=pixels(original[0]), copy=pixels(marked[0]), output=received.map(pixels).sort((a,b)=>b.light-a.light);
  console.log('标注前、标注后和接口收到的图像',source,copy,output);
  assert.ok(source.circle<10 && source.arrow<10 && copy.circle>120 && copy.arrow>40);
  assert.ok(output[0].circle>120 && output[0].arrow>40 && Math.abs(output[0].light-copy.light)<5);
  assert.ok(output[1].light<60 && output[1].circle<10 && output[1].arrow<10);
  for (const part of ['src','tests']) assert.ok(blocks().some(b=>b.text?.includes('THEME_MARKER_'+part)));
  console.log('通过 实际绘制两笔、对照、逐字节恢复、仅提交已确认的副本及第二张原图，文件引用一同送达');
} finally { await w.close(); }
