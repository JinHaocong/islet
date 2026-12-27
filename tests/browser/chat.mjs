// 在编译好的应用里打开一个聊天，说一句话并收到回复。页面和后台之间走的是真实通道，接口是假的。
// 运行：node tests/browser/chat.mjs
import { sample } from '../sample.mjs';
import { launch, pause } from './chromium.mjs';

const made = await sample();
const app = await launch({ user: made.user, service: made.env });
const errors = [];
let page;
const tight = text => text.replace(/\s+/g, '');
const screen = () => page.run(() => { const lines = window.isletTerminal?.buffer.active; return lines ? Array.from({ length: lines.length }, (_, index) => lines.getLine(index).translateToString(true)).join('\n') : ''; });
/** 等画面里出现这些字，返回用了多少秒。 */
async function show(words) {
  const began = Date.now();
  while (Date.now() - began < 15_000) { if (tight(await screen()).includes(words)) return (Date.now() - began) / 1000; await pause(100); }
  throw new Error(`等不到“${words}”\n画面：${tight(await screen()).slice(-300)}\n页面：${await page.run(() => document.querySelector('.nfc-file-workspace-center')?.innerText ?? document.body.innerText)}`);
}
let problem;
try {
  // 标签页显示过才会打开会话，所以要放在前台。
  page = await app.open('about:blank', true);
  await page.send('Runtime.enable');
  app.on(({ method, params, sessionId }) => { if (method === 'Runtime.exceptionThrown' && sessionId === page.sessionId) errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text); });
  await page.go('chrome://islet/claude/' + made.chats.vite);
  const opened = await show('构建通过');
  await page.run(() => document.querySelector('.xterm-helper-textarea').focus());
  await page.send('Input.insertText', { text: '你好' }); await pause(300);
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
  const answered = await show('FAKE_REPLY');
  console.log(`打开聊天 ${opened} 秒，收到回复 ${answered} 秒`);
} catch (error) { problem = error.message; }
if (errors.length) problem = [problem, `页面报错 ${errors.length} 次：${errors[0]}`].filter(Boolean).join('\n');
await app.close(); made.proxy.close();
console.log(problem ? '未通过\n' + problem : '通过');
process.exit(problem ? 1 : 0);
