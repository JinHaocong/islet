// 签名包的原生窗口。只用 sample 的假资料、模拟钥匙串与本机代理。
// node tests/browser/interactions.mjs [截图目录]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openWindow } from './window.mjs';

const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
const w = await openWindow({ size: [1360,830], page: 'chrome://islet/newtab' });
try {
  const home = 'islet/newtab', room = 'islet/claude/', settings = 'islet/settings';
  const ready = (part, fn, name) => w.until(() => w.run(part, fn).catch(() => false), name, 12_000);
  const shot = async (part, name) => {
    if (!folder) return;
    await w.run(part, async () => {
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished));
    });
    await w.shot(join(folder, name + '.png'));
  };
  await ready(home, () => document.querySelectorAll('.islet-recent button').length === 2, '最近会话');
  await w.run(home, () => document.querySelector('.islet-recent button')
    .dispatchEvent(new PointerEvent('pointermove', { pointerType:'mouse', bubbles:true })));
  await ready(home, () => !!document.querySelector('.islet-focus-corners[data-placed]'), '悬停显示四角框');
  await shot(home, 'focus');
  await w.run(home, () => document.querySelector('.islet-recent-actions button').click());
  await ready(home, () => document.querySelector('.islet-peek-answer')?.innerText.includes('从 0 开始计算'), '本地记录');
  assert.deepEqual((await w.user.ask({op:'sessions'})).sessions, []);
  assert.equal(w.proxy.requests.length, 0);
  await shot(home, 'peek');
  await w.run(home, () => {
    window.transitionResult = [];
    const transition = document.startViewTransition.bind(document);
    document.startViewTransition = fn => {
      const t = transition(fn);
      t.ready.then(() => window.transitionResult.push(getComputedStyle(document.querySelector('.islet-back-home .islet-wordmark, .islet-horizon > .islet-wordmark')).viewTransitionName), () => window.transitionResult.push('skipped'));
      return t;
    };
    document.querySelector('.islet-peek-enter').click();
  });
  await ready(room, () => document.querySelector('.islet-dimension') && window.transitionResult.length, '跨页字标与真实终端');
  const transitions = await w.run(room, () => window.transitionResult);
  assert.deepEqual(transitions,['islet-wordmark']);
  await w.run(room, () => document.querySelector('.islet-dimension').click());
  await ready(room, () => !!document.querySelector('.islet-widths'), '列宽选单');
  await w.run(room, () => [...document.querySelectorAll('.islet-widths button')].find(b => b.textContent.includes('100')).click());
  await ready(room, () => window.isletTerminal?.cols === 100 && document.querySelector('.islet-dimension')?.textContent.includes('100'), '100 列');
  const info = (await w.send('Target.getTargets')).targetInfos.find(t => t.url.includes(room));
  const { sessionId } = await w.send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
  const [x,y] = await w.run(room, () => {
    const box = document.querySelector('.islet-divider.right').getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  });
  await w.send('Input.dispatchMouseEvent', { type:'mouseMoved', x, y }, sessionId);
  await w.send('Target.detachFromTarget', { sessionId });
  await shot(room, 'columns');
  await w.run(room, () => document.querySelector('.islet-back-home').click());
  await ready(home, () => window.transitionResult.length === 2 && !document.activeViewTransition, '返回首页');
  assert.deepEqual(await w.run(home, () => window.transitionResult), ['islet-wordmark','islet-wordmark']);
  console.log('通过 速览不启动会话、不访问接口，字标双向转场和 100 列终端');
  await w.run(home, () => document.querySelector('.islet-appearance').dispatchEvent(new MouseEvent('contextmenu',{ bubbles:true,cancelable:true })));
  await ready(home, () => !!document.querySelector('.islet-theme-fan[data-open=true]'), '展开主题');
  await shot(home,'fan');
  await w.run(home, () => document.querySelector('.islet-theme-choices button:nth-of-type(2)').click());
  await ready(home, () => document.documentElement.dataset.theme === 'dark', '快捷切换');
  const tab = await w.open('chrome://islet/settings/appearance', true);
  await ready(settings, () => document.querySelector('.islet-mirror-sheet')?.dataset.night === 'true', '设置同步为深色');
  await tab.run(() => document.querySelector('.islet-theme-picker button').dispatchEvent(new PointerEvent('pointerover', { pointerType:'mouse',bubbles:true })));
  await ready(settings, () => document.querySelector('.islet-mirror-sheet').dataset.night === 'false', '只试用浅色');
  assert.equal(await tab.run(() => document.documentElement.dataset.theme), 'dark');
  await shot(settings,'appearance');
  await tab.go('chrome://islet/settings/network?focus=port');
  await ready(settings, () => document.activeElement === document.querySelector('.islet-port input') && !!document.querySelector('.islet-field-target svg'), '端口聚焦');
  await tab.run(() => { const a = document.querySelector('.islet-field-target path').getAnimations()[0]; if (a) { a.pause(); a.currentTime=920; } });
  if (folder) await w.shot(join(folder,'port.png'));
  await tab.run(() => document.querySelector('.islet-test-button').click());
  await ready(settings, () => !!document.querySelector('.islet-probe[data-state=success]'), '本机代理测试');
  console.log('通过 主题选择同步、临时试色不保存、端口聚焦与原位结果');
} finally { await w.close(); }
