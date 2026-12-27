// 只检查登录请求去向，真实 Claude Code 生成认证地址，模拟代理拒绝隧道，不转发、不输出认证参数。
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { daemon } from '../fake.mjs';
import { sample } from '../sample.mjs';
import { openWindow } from './window.mjs';

for (const first of [true, false]) {
  const shared = await sample({ config: { setupDone: !first } });
  const { user, proxy, env } = shared;
  delete user.env.ISLET_TEST_API;
  delete env.ISLET_TEST_LOGIN;
  rmSync(user.at('.islet/claude/.claude.json'));
  // 如果误用系统打开，测试用程序只做标记，不能写下 URL。
  writeFileSync(env.ISLET_TEST_OPEN, `#!/bin/sh\ntouch '${user.at('opened')}'\nexit 1\n`);
  const service = await daemon(user, env);
  try {
    const part = first ? 'welcome' : 'newtab/claude';
    const w = await openWindow({ shared, page: `chrome://islet/${part}` });
    try {
      const click = async text => w.until(() => w.run(part, text => {
        const b = [...document.querySelectorAll('button')].find(b => !b.disabled && b.textContent.trim() === text);
        b?.click(); return Boolean(b);
      }, text), text);
      if (first) {
        await click('下一步');
        await w.until(() => w.run(part, () => !!document.querySelector('select[aria-label=时区]')), '选择时区');
        await click('下一步');
      }
      const source = (await w.send('Target.getTargets')).targetInfos.find(t => t.url.includes(part));
      await click('登录');
      await w.until(async () => {
        const { targetInfos } = await w.send('Target.getTargets');
        return targetInfos.some(t => {
          if (t.type !== 'page' || t.targetId === source.targetId || !t.url.startsWith('https://')) return false;
          const url = new URL(t.url), back = url.searchParams.get('redirect_uri');
          return /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/.test(url.hostname) && back && new URL(back).hostname === 'localhost' && proxy.tunnels.includes(url.hostname + ':443');
        });
      }, '登录标签和本机代理上的对应请求', 12_000);
      assert.ok(!existsSync(user.at('opened')) && !proxy.requests.length);
      console.log('通过', first ? '首次设置' : '新建会话', '官方认证地址在 Islet 新标签中导航，回调指向本机，隧道请求由本机模拟代理截停');
    } finally { await w.close(); }
  } finally { service.kill(); proxy.close(); user.remove(); }
}
