// 启动编译好的 Islet 并通过调试接口操作。用临时的用户目录、浏览器资料和假钥匙串，不碰真实数据。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { daemon, home, ROOT } from '../fake.mjs';
import { browserTree } from './network-observation.mjs';

export const APP = process.env.ISLET_CHROMIUM ?? join(homedir(), 'chromium/src/out/dev/Islet.app/Contents/MacOS/Islet');
export const pause = time => new Promise(done => setTimeout(done, time));

/** 一条调试连接。`send` 发命令，`on` 收事件。 */
async function connect(url) {
  const socket = new WebSocket(url), waiting = new Map(), listeners = new Set();
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('连不上浏览器')); });
  let last = 0;
  socket.onclose = () => {
    for (const { fail, method } of waiting.values()) fail(new Error(`${method}：浏览器已断开`));
    waiting.clear();
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return listeners.forEach(listen => listen(message));
    const { done, fail, method } = waiting.get(message.id);
    waiting.delete(message.id);
    message.error ? fail(new Error(`${method}：${message.error.message}`)) : done(message.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    if (socket.readyState !== WebSocket.OPEN) return fail(new Error(`${method}：浏览器已断开`));
    waiting.set(++last, { done, fail, method });
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });
  const on = listen => { listeners.add(listen); return () => listeners.delete(listen); };
  return { send, on, close: () => socket.close() };
}

/**
 * `config` 是 Islet 的设置，与 `~/.islet/config.json` 相同；要自己准备用户目录时改传 `user`，`service` 是后台服务另加的环境变量。
 * `shown` 为真时运行完整浏览器。`startPage` 模拟正常启动，不加会让调试器保活进程的参数。
 * `reuseService` 用于重开应用，调用方自己负责启动和清理后台及临时用户。
 */
export async function launch({ config = {}, user = home({ proxy: { kind: 'http', port: 9 }, ...config }), service: more = {}, reuseService = false,
  args = [], env = {}, shown = false, startPage, dir = mkdtempSync('/private/tmp/islet-cr.') } = {}) {
  const service = reuseService ? null : await daemon(user, more);
  const flags = startPage ? ['--no-first-run', startPage] : [shown ? '--no-startup-window' : '--headless=new'];
  const child = spawn(APP, [`--user-data-dir=${dir}`, '--remote-debugging-port=0', '--use-mock-keychain',
    ...args, ...flags], { env: { ...process.env, ISLET_HOME: user.at('.islet'), ISLET_TEST_DAEMON: join(ROOT,'target/debug/isletd'), ...env }, stdio: 'ignore' });
  const ended = new Promise(done => child.once('close', done));
  const cleanup = () => {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
    finally { if (service) { service.kill(); user.remove(); } }
  };
  const file = join(dir, 'DevToolsActivePort');
  let browser, failure;
  child.once('error', error => { failure = error; });
  try {
    for (let i = 0; i < 200 && !existsSync(file) && !failure && child.exitCode === null && !child.signalCode; i++) await pause(50);
    if (failure) throw failure;
    await pause(50);
    const [port, path] = readFileSync(file, 'utf8').split('\n');
    browser = await connect(`ws://127.0.0.1:${port}${path}`);
  } catch (error) {
    child.kill('SIGKILL'); await ended; cleanup(); throw error;
  }
  /** 打开一个网页，返回可以执行脚本的对象。打不开时 `error` 是原因。后台标签页不加载视频，测视频时要设 `front`。 */
  const open = async (url = 'about:blank', front = false) => {
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', background: !front });
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => browser.send(method, params, sessionId);
    await send('Page.enable');
    const go = async next => {
      const { promise: loaded, resolve } = Promise.withResolvers();
      const off = browser.on(message => { if (message.sessionId === sessionId && message.method === 'Page.loadEventFired') resolve(); });
      let timeout;
      try {
        const { errorText } = await send('Page.navigate', { url: next });
        if (!errorText) {
          timeout = setTimeout(resolve, 15_000);
          await loaded;
        }
        return errorText;
      } finally { off(); clearTimeout(timeout); }
    };
    const run = async (code, ...input) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(${code})(...${JSON.stringify(input)})`, awaitPromise: true, returnByValue: true, userGesture: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    const error = url === 'about:blank' ? undefined : await go(url);
    return { targetId, sessionId, send, go, run, error, close: () => browser.send('Target.closeTarget', { targetId }) };
  };
  /** 浏览器和它的全部子进程。 */
  const processes = () => browserTree(execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }), child.pid);
  const close = async () => {
    // 日志到进程退出时才写完。强制结束只用于清理，不能当作正常退出。
    if (child.exitCode === null && !child.signalCode) void browser.send('Browser.close').catch(() => {});
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      const code = await ended;
      if (code !== 0) throw new Error(`Islet 未正常退出：${child.signalCode ?? code}`);
    } finally { clearTimeout(timeout); browser.close(); cleanup(); }
  };
  return { dir, child, ended, user, open, processes, close, send: browser.send, on: browser.on };
}
