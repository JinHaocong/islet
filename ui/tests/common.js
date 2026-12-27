// 各个流程共用：打开页面、点击、等文字、读终端画面。由 scripts/test-ui.sh 拼在流程前面，{{…}} 换成实际的值。
const { openSync, readFileSync, writeFileSync, appendFileSync, existsSync, readlinkSync, rmSync, mkdirSync, chmodSync, lstatSync, renameSync } = await import('node:fs');
const { createServer } = await import('node:net');
const { execFileSync, spawn } = await import('node:child_process');
const BASE = 'http://127.0.0.1:{{PORT}}/', HOME = '{{HOME}}', PROXY = {{PROXY}}, ROOT = '{{ROOT}}', CHATS = JSON.parse('{{CHATS}}'), at = path => `${HOME}/${path}`;
const NAME = 'islet ui {{FLOW}} {{PORT}}', has = (await listTaskSpaces()).find(space => space.name === NAME);
const task = has ? await useTaskSpace(NAME) : await createTaskSpace(NAME), page = task.page('p1');
await page.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 710, deviceScaleFactor: 1, mobile: false });

const pause = time => new Promise(done => setTimeout(done, time));
/** 保存过设置才有这个文件。 */
const config = () => existsSync(at('.islet/config.json')) ? JSON.parse(readFileSync(at('.islet/config.json'), 'utf8')) : { proxy: {} };
const must = (ok, why) => { if (!ok) throw new Error(why); };
const until = async (check, why, time = 8000) => { for (const began = Date.now(); Date.now() - began < time;) { if (await check()) return; await pause(50); } throw new Error('等不到：' + why); };
const visit = async place => { await page.goto(BASE + place); await page.waitForSelector('#root > *', { timeout: 6000 }); };
const place = () => page.evaluate(() => location.pathname.slice(1));
const text = () => page.evaluate(() => document.body.innerText);
const see = (words, time) => until(async () => (await text()).includes(words), words, time);
const gone = words => until(async () => !(await text()).includes(words), `“${words}”消失`);
/** 等按钮出现并且可以点，再点。 */
const click = async (selector, label) => {
  let problem;
  await until(async () => !(problem = await page.evaluate(([selector, label]) => {
    const found = [...document.querySelectorAll(selector)].find(item => !label || item.textContent.trim() === label || item.getAttribute('aria-label') === label);
    if (!found) return '没有出现';
    if (found.disabled) return '一直不可点';
    found.click();
  }, [selector, label])), '', 4000).catch(() => { throw new Error(`${selector} ${label ?? ''} ${problem}`); });
};
/** 像用户那样真的点一下，用于会打开新标签页的按钮。返回新开的标签页。 */
const clickOpen = async label => { const [popup] = await Promise.all([page.waitForEvent('popup', { timeout: 6000 }), page.click(`button:has-text("${label}")`)]); return popup; };
const disabled = label => page.evaluate(label => [...document.querySelectorAll('button')].find(item => item.textContent.trim() === label)?.disabled, label);
/** 首次核验程序失败时，从界面重试一次。重试只检查本机版本，不会打开登录页。 */
const waitForLogin = async () => {
  const retry = '重试检查 Claude Code';
  await until(async () => await disabled('登录') === false || await disabled(retry) === false, '首次登录程序核验', 12_000);
  if (await disabled(retry) === false) {
    console.log('首次登录程序核验未完成，按页面提示重试一次');
    await click('button', retry);
  }
  await until(async () => await disabled('登录') === false, '登录按钮可用', 12_000);
};
/** 像设置页那样改设置。直接改设置文件，后台不会知道。 */
const patch = change => page.evaluate(async change => {
  const socket = new WebSocket(`ws://${location.host}/islet-bridge`); socket.binaryType = 'arraybuffer'; await new Promise(done => { socket.onopen = done; });
  const body = new TextEncoder().encode(JSON.stringify({ op: 'changeConfig', patch: change })), frame = new Uint8Array(4 + body.length); new DataView(frame.buffer).setUint32(0, body.length); frame.set(body, 4);
  socket.send(frame); await new Promise(done => { socket.onmessage = done; }); socket.close();
}, change);
const choose = (label, value) => page.selectOption(`select[aria-label='${label}']`, value);
/** 像浏览器那样关闭标签页。返回 `true` 表示页面不询问，可以直接关。 */
const mayClose = () => page.evaluate(() => { const { ask } = window.isletBrowser; ask?.(); return !ask; });
const toggle = label => click(`input[aria-label='${label}']`);

/** 打开一页并截图。窗口在后台时，闲置的页面不再绘制，截图会一直等，所以打开后马上截，卡住就重新打开。 */
const capture = async (address, path, ready = async () => {}) => {
  for (let i = 0; i < 4; i++) {
    await visit(address); await ready();
    const taken = page.screenshot({ path }).then(() => true, () => false);
    if (await Promise.race([taken, pause(1500)])) return;
  }
  throw new Error('截不了图 ' + address);
};
const tight = words => words.replace(/\s+/g, '');
/** 终端画在画布上，从 xterm 里读文字。 */
const screen = () => page.evaluate(() => { const lines = window.isletTerminal?.buffer.active; return lines ? Array.from({ length: lines.length }, (_, index) => lines.getLine(index).translateToString(true)).join('\n') : ''; });
const show = async (words, time = 15_000) => { try { await until(async () => tight(await screen()).includes(tight(words)), words, time); } catch (error) { throw new Error(`${error.message}，画面：${tight(await screen()).slice(-160) || `没有终端，页面：${tight(await text()).slice(-300)}`}`); } };
const focus = () => page.evaluate(() => document.querySelector('.xterm-helper-textarea').focus());
/** 像用户那样输入一句话再按回车。 */
const say = async words => { await focus(); await page.cdp('Input.insertText', { text: words }); await pause(300); await page.keyboard.press('Enter'); };
const badge = () => page.evaluate(() => document.querySelector('.nfc-file-workspace-toolbar .nfc-status-badge, .nfc-file-workspace-toolbar [class*=badge]')?.textContent.trim());
const state = async label => { try { await until(async () => await badge() === label, `状态“${label}”`, 10_000); } catch (error) { throw new Error(`${error.message}，现在是“${await badge()}”，画面：${tight(await screen()).slice(-900)}`); } };

/** 依次运行，最后报告。只运行名字里含 {{ONLY}} 的项目。 */
async function runAll(tests) {
  let passed = 0;
  const began = Date.now(), only = '{{ONLY}}', wanted = Object.entries(tests).filter(([name]) => !only || name.includes(only));
  for (const [name, run] of wanted) {
    try { await run(); passed++; } catch (error) { console.log('未通过', name, String(error.message).slice(0, 6000)); }
  }
  console.log(`通过 ${passed}/${wanted.length}，${Math.round((Date.now() - began) / 1000)} 秒`);
}
