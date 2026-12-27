// 仅用临时资料、模拟钥匙串和本机接口，检查正式窗口和多标签的生命周期。
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../fake.mjs';
import { openWindow } from './window.mjs';

const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
const home = 'chrome://islet/newtab/claude', reuse = 'newtab/claude?reuse=';
const w = await openWindow({ size: [1360, 830], page: home, demo: { config: { permissionMode: 'plan' } } });
try {
  const tabs = async () => (await w.send('Target.getTargets')).targetInfos.filter(t => t.type === 'page');
  const origin = (await tabs()).find(t => t.url === home);
  const { sessionId } = await w.send('Target.attachToTarget', { targetId: origin.targetId, flatten: true });
  const send = (method, params) => w.send(method, params, sessionId);
  const run = async (fn, ...args) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = (fn, name) => w.until(() => run(fn), name, 9000);
  const click = selector => run(sel => document.querySelector(sel).click(), selector);
  const activate = async () => {
    await w.send('Target.activateTarget', { targetId: origin.targetId });
    await until(() => !document.hidden, '返回原稿');
  };
  const shot = async (name, part) => {
    if (!folder) return;
    const settle = async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished));
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    };
    if (part) await w.run(part, settle); else await run(settle);
    await w.shot(join(folder, name + '.png'));
  };
  await until(() => !!document.querySelector('.islet-compose textarea'), '输入区');
  const prompt = '请对照两张截图检查深色模式。\n先列出修改建议，保留现有布局。';
  const project = w.user.at('MyProject/my-blog');
  for (const dir of ['src','test','draft']) {
    mkdirSync(join(project, dir));
    writeFileSync(join(project, dir, '首页 样式.md'), `STYLE_MARK_${dir}`);
  }
  await run(() => document.querySelector('textarea').focus());
  await send('Input.insertText', { text: prompt });
  await send('Input.insertText', { text: '@' });
  await until(() => document.querySelectorAll('.islet-ref-results button').length === 3, '引用面板');
  for (const dir of ['src', 'test']) await click(`.islet-ref-results [aria-label="${dir}/首页 样式.md"]`);
  await shot('files');
  await click('.islet-ref-insert');
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId, files: ['newtab','dark-newtab'].map(n => join(ROOT, 'design/v8/frames', n+'.png')) });
  await until(() => document.querySelectorAll('.islet-preview').length === 2, '两张截图');
  await shot('draft');
  await click('.islet-preview');
  await until(() => !!document.querySelector('.iv-stage'), '查看器');
  const doubleClick = () => run(() => {
    const el = document.querySelector('.iv-stage');
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles:true, clientX:box.left+box.width*.61, clientY:box.top+box.height*.35 }));
  });
  await doubleClick();
  await until(() => document.querySelector('.iv-tools output').textContent === '100%', '原大');
  await doubleClick();
  await until(() => document.querySelector('.iv-tools output').textContent === '200%' && !!document.querySelector('.iv-map'), '200% 小地图');
  const pose = () => run(() => document.querySelector('.iv-photo').style.transform);
  const before = await pose();
  await click('.iv-strip button:last-child');
  await until(() => document.querySelector('.iv-photo').alt.startsWith('dark-newtab'), '深色截图');
  assert.equal(await pose(), before);
  await shot('zoom');
  await click('.islet-image-viewer .iv-quick button:last-child');
  await until(() => !document.querySelector('dialog[open]'), '关闭预览');
  const peek = async () => {
    await click('.islet-recent-actions button');
    await until(() => !!document.querySelector('.islet-peek-reuse'), '复用入口');
  };
  await peek(); await shot('peek');
  await click('.islet-peek-reuse');
  const inDraft = fn => w.run(reuse, fn);
  const waitDraft = () => w.until(() => inDraft(() => !document.hidden && !!document.querySelector('.islet-reuse small')).catch(() => false), '取回原文', 9000);
  await waitDraft();
  assert.deepEqual(await inDraft(() => [document.querySelector('textarea').value,document.querySelector('[aria-label="权限"]').value,
    document.querySelectorAll('.islet-preview,.islet-ref-chip').length]), ['文章列表翻到第二页时内容重复，修一下','default',0]);
  await shot('reuse',reuse);
  await inDraft(() => {
    const el = document.querySelector('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el,'复用后已手动修改');
    el.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('.islet-reuse button').click();
  });
  await until(() => !document.hidden, '一键返回原稿');
  await peek(); await click('.islet-peek-reuse'); await waitDraft();
  assert.equal(await inDraft(() => document.querySelector('textarea').value),'复用后已手动修改');
  assert.equal((await tabs()).filter(t => t.url.includes(reuse)).length,1);
  assert.deepEqual((await w.user.ask({op:'sessions'})).sessions, []);
  assert.equal(w.proxy.requests.length,0);
  console.log('通过 项目引用、图片视野、取回原文、原生返回和重复取回保留编辑，无自动调用');
  await activate();
  const room = 'islet/claude/' + w.chats.page;
  const waitRoom = () => w.until(() => w.run(room, () => !document.hidden && !!document.querySelector('.islet-bell')).catch(() => false), '会话已打开', 10000);
  await click('.islet-recent button'); await waitRoom(); await activate();
  await peek(); await click('.islet-peek-enter'); await waitRoom();
  assert.equal((await tabs()).filter(t => t.url.includes(room)).length,1);
  await activate();
  assert.deepEqual(await run(() => [document.querySelector('textarea').value,document.querySelector('[aria-label="权限"]').value,
    document.querySelectorAll('.islet-preview').length,document.querySelectorAll('.islet-ref-chip').length]), [prompt,'plan',2,2]);
  const timing = await run(() => {
    const el = document.querySelector('.islet-appearance');
    el.dispatchEvent(new PointerEvent('pointerdown',{button:0,bubbles:true,isPrimary:true}));
    const a = el.getAnimations({subtree:true}).find(a => a.animationName === 'islet-hold');
    const { delay,duration } = a.effect.getTiming();
    return [delay,duration];
  });
  assert.deepEqual(timing,[120,210]);
  await until(() => !!document.querySelector('.islet-theme-fan[data-open=true]'), '长按展开');
  await run(() => {
    const el = document.querySelector('.islet-appearance');
    el.dispatchEvent(new PointerEvent('pointerup',{button:0,bubbles:true,isPrimary:true}));
    el.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
  });
  await shot('theme');
  assert.ok(await run(() => document.documentElement.dataset.theme==='light' && !!document.querySelector('.islet-theme-fan[data-open=true]')));
  console.log('通过 另开历史、重复复用、保护原稿图片引用与权限、长按松开不切色');
  await run(() => document.querySelector('textarea').focus());
  await click('.islet-compose button[type=submit]');
  const blocks = () => w.proxy.requests.flatMap(r => r.message.messages.flatMap(m => Array.isArray(m.content) ? m.content : []));
  await w.until(() => blocks().some(b => b.text?.includes(prompt)), '主动提交原稿', 16000);
  const body = blocks().map(b => b.text).join('\n');
  assert.ok(body.includes('STYLE_MARK_src') && body.includes('STYLE_MARK_test') && !body.includes('STYLE_MARK_draft'));
  assert.equal(blocks().filter(b => b.type==='image').length,2);
  console.log('通过 原生窗口提交，已选两条引用和两张图片送达本机假接口，未带入第三个同名文件');
} finally { await w.close(); }
