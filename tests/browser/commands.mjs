// 在 Islet 会话和 zsh 伪终端里执行相同命令。只用临时仓库、本地依赖和假接口。
// 运行：node tests/browser/commands.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sample } from '../sample.mjs';
import { terminal } from '../terminal.mjs';
import { launch, pause } from './chromium.mjs';

const push = 'git push --porcelain ./.mirror.git HEAD:refs/heads/main';
const install = 'pnpm install --offline --ignore-scripts --store-dir=./.store --reporter=silent && node -p "require(\'local-demo\')"';
const made = await sample(), { user, chats, proxy } = made;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: user.env, encoding: 'utf8' }).trim();
const read = file => readFileSync(file, 'utf8').trim();

/** 两份仓库从假用户的同一个初始提交复制，推送目标都是各自目录下的裸仓库。 */
function fixture(project) {
  const cwd = user.at('MyProject', project);
  cpSync(user.at('project/.git'), join(cwd, '.git'), { recursive: true });
  git(cwd, 'init', '--quiet', '--bare', '.mirror.git');
  mkdirSync(join(cwd, 'demo'));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, dependencies: { 'local-demo': 'file:demo' } }));
  writeFileSync(join(cwd, 'demo/package.json'), JSON.stringify({ name: 'local-demo', version: '1.0.0' }));
  writeFileSync(join(cwd, 'demo/index.js'), 'module.exports = "LOCAL_MODULE_READY";\n');
  return cwd;
}

async function until(check, label) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await pause(100); }
  throw new Error(`等不到${label}`);
}

/** 确认来自真实的 Claude Code，数字键必须在确认框完成绘制之后按。 */
async function press(page, key) {
  await page.run(() => document.querySelector('.xterm-helper-textarea').focus());
  const info = key === 'Escape' ? { code: 'Escape', windowsVirtualKeyCode: 27 }
    : key === 'Enter' ? { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }
      : { code: 'Digit1', windowsVirtualKeyCode: 49, text: '1' };
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, ...info, text: type === 'keyDown' ? info.text : undefined });
}

async function checkSession(app, page, cwd) {
  const state = label => page.run(text => document.querySelector('.nfc-file-workspace-toolbar .nfc-status-badge')?.innerText.trim() === text, label);
  const say = async command => {
    await page.run(() => document.querySelector('.xterm-helper-textarea').focus());
    await page.send('Input.insertText', { text: `请执行 RUN:${command}:END` });
    await pause(300); await press(page, 'Enter');
  };
  const approve = async (command, untouched) => {
    await say(command);
    await until(() => state('等你确认'), '命令审批');
    await pause(1100);
    assert.ok(untouched(), '批准之前不该执行');
    await press(page, '1');
  };
  const execute = async (command, untouched, expected) => {
    const start = proxy.requests.length;
    await approve(command, untouched);
    const reply = () => proxy.requests.slice(start).flatMap(r => r.message.messages.at(-1).content).find(item => item.type === 'tool_result');
    await until(reply, '命令结果');
    const result = reply();
    assert.ok(!result.is_error, JSON.stringify(result.content).slice(-500));
    assert.match(JSON.stringify(result.content), expected);
    await until(() => state('已完成'), '命令结束');
  };
  await until(() => page.run(() => Boolean(document.querySelector('[data-phase=live] .xterm-helper-textarea'))), '会话打开');
  const observer = user.attach(chats.vite);
  try {
    await observer.until('构建通过');
    const current = async () => (await user.ask({ op: 'sessions' })).sessions.find(s => s.chat === chats.vite);
    const session = await current();
    assert.equal(session.cwd, cwd);
    const { windowId } = await app.send('Browser.getWindowForTarget', { targetId: page.targetId });
    const size = () => page.run(() => [window.isletTerminal.cols, window.isletTerminal.rows]);
    const before = await size();
    await app.send('Browser.setWindowBounds', { windowId, bounds: { width: 1000, height: 650 } });
    await until(async () => {
      const [cols, rows] = await size(), last = observer.sizes.at(-1);
      return cols !== before[0] && rows !== before[1] && last?.[0] === cols && last[1] === rows;
    }, '前后端终端行列同步');
    console.log('通过 窗口调整后 xterm.js 与后台尺寸一致', before.join('×'), '→', (await size()).join('×'));
    await execute(push, () => !existsSync(join(cwd, '.mirror.git/refs/heads/main')), /refs\/heads\/main/);
    await execute(install, () => !existsSync(join(cwd, 'node_modules')), /LOCAL_MODULE_READY/);
    const marker = join(cwd, 'running.pid');
    await approve(`python3 -c "import os,time; open('running.pid','w').write(str(os.getpid())); time.sleep(60)"`, () => !existsSync(marker));
    await until(() => existsSync(marker) && /^\d+$/.test(read(marker)), '长命令开始');
    const pid = read(marker), alive = () => spawnSync('/bin/ps', ['-p', pid], { stdio: 'ignore' }).status === 0;
    assert.ok(alive());
    await press(page, 'Escape');
    await until(() => !alive(), 'Esc 中断进程');
    assert.equal((await current()).session, session.session);
    console.log('通过 审批前无副作用，Esc 中断已启动的进程，会话仍在');
  } finally { observer.close(); }
}

let app;
try {
  for (const name of ['git', 'node', 'pnpm']) symlinkSync(execFileSync('/usr/bin/which', [name], { encoding: 'utf8' }).trim(), user.at('bin', name));
  appendFileSync(user.at('.zshrc'), 'export PATH="$HOME/bin:$PATH" GIT_ALLOW_PROTOCOL=file GIT_CONFIG_NOSYSTEM=1 CI=true XDG_CACHE_HOME="$HOME/.cache" XDG_DATA_HOME="$HOME/.local/share"\n');
  const outside = fixture('my-blog'), inside = fixture('shop-web');
  const control = terminal(['/bin/zsh', '-lic', `${push} && ${install}`], { cwd: outside, env: user.env });
  assert.equal(await control.closed, 0, control.text());
  assert.match(control.text(), /LOCAL_MODULE_READY/);
  app = await launch({ shown: true, user, service: made.env, args: ['--window-size=1280,800', '--disable-backgrounding-occluded-windows'] });
  const page = await app.open('chrome://islet/claude/' + chats.vite, true);
  await checkSession(app, page, inside);
  const head = git(user.at('project'), 'rev-parse', 'HEAD');
  for (const cwd of [inside, outside]) assert.equal(git(cwd, '--git-dir=.mirror.git', 'rev-parse', 'refs/heads/main'), head);
  console.log('通过 git push 两份临时裸仓库都指向相同的初始提交', head);
  for (const name of ['pnpm-lock.yaml', 'node_modules/local-demo/index.js']) assert.deepEqual(readFileSync(join(inside, name)), readFileSync(join(outside, name)));
  console.log('通过 pnpm install --offline 两份锁文件、依赖内容和模块输出一致');
} finally {
  try { if (app) await app.close(); else user.remove(); } finally { proxy.close(); }
}
