// 测试用的假环境：临时用户目录、假账号，以及同时充当“指定端口”和 Claude 接口的本机服务。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { plain } from './terminal.mjs';
import { testClaude } from './test-program.mjs';
export { testClaude, TEST_VERSION } from './test-program.mjs';

export const ROOT = new URL('..', import.meta.url).pathname;
export const LAUNCHER = join(ROOT, 'target/debug/islet-claude');
export const API = 'http://api.islet.invalid';

const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
let replies = 0;
/** 按 Claude 接口的流式格式回复一段文字，或要求执行一条命令。编号不能重复，否则 Claude 会当成同一条合并。 */
function reply(model, block) {
  const tool = block.type === 'tool_use';
  return event('message_start', { message: { id: `m${++replies}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
    + event('content_block_start', { index: 0, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } })
    + event('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } })
    + event('content_block_stop', { index: 0 })
    + event('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
    + event('message_stop', {});
}

/**
 * 假的上游代理。经过出口转来的请求带完整网址；直接访问的只有路径，两者可以区分。
 * `open` 决定隧道请求是否成功。用户说的话里有 `RUN:命令` 时，先要求 Claude 执行它，拿到结果后再回复。
 */
export async function upstream({ open = false } = {}) {
  const requests = [], tunnels = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', part => body += part).on('end', () => {
      const url = request.url.replace(`${API}:80/`, '/');
      if (request.method !== 'POST' || !url.startsWith('/v1/messages') || url.includes('count_tokens')) {
        return response.writeHead(404).end();
      }
      // 只看用户最近说的一句话，这样同一个聊天里可以执行多次命令。
      const message = JSON.parse(body), said = message.messages?.findLastIndex(item => item.role === 'user' && JSON.stringify(item).includes('RUN:') && !JSON.stringify(item).includes('"tool_result"'));
      const text = JSON.stringify(message.messages?.slice(Math.max(said, 0)));
      requests.push({ url: request.url, headers: request.headers, message, text: body });
      // 图片的 Base64 很长，避免对整段重复回溯。按最后一个命令标记取值。
      const marker = text.lastIndexOf('RUN:');
      const command = marker < 0 ? undefined : text.slice(marker + 4).match(/^(.*?):END/)?.[1];
      const block = command && !text.includes('"tool_result"') && message.tools?.length
        ? { type: 'tool_use', id: `tool_${replies}`, name: 'Bash', input: { command: JSON.parse(`"${command}"`), description: '测试' } }
        : { type: 'text', text: 'FAKE_REPLY' };
      response.writeHead(200, { 'content-type': 'text/event-stream' }).end(reply(message.model, block));
    });
  });
  // 默认拒绝隧道，确认没有请求真的发往外网；`open` 时只回应已连上，也不会真的去连。
  server.on('connect', (request, socket) => { tunnels.push(request.url); socket.on('error', () => {}).end(`HTTP/1.1 ${open ? '200 OK' : '503 No'}\r\n\r\n`); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { requests, tunnels, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

const frame = message => {
  const body = Buffer.from(JSON.stringify(message)), size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body]);
};

/** 直接启动后台服务，等它准备好。 */
export async function daemon(user, more = {}) {
  const child = spawn(join(ROOT, 'target/debug/isletd'), { env: { ...user.env, ...more }, stdio: 'ignore' });
  for (let i = 0; i < 200 && !existsSync(user.at('.islet/run/sessions.json')); i++) await new Promise(done => setTimeout(done, 20));
  return child;
}

/** 临时用户目录：外部的说明、技能、hooks、登录文件和一个 Git 项目，全部是假的。 */
export function home(config) {
  const program = testClaude();
  const dir = mkdtempSync('/private/tmp/islet-e2e.'), at = (...parts) => join(dir, ...parts);
  for (const path of ['.claude/skills/demo', '.claude/backups', '.islet', 'project', 'bin']) mkdirSync(at(path), { recursive: true });
  writeFileSync(at('.claude/CLAUDE.md'), 'MARK_GLOBAL 全局说明\n');
  writeFileSync(at('.claude/skills/demo/SKILL.md'), '---\nname: demo\ndescription: MARK_SKILL 演示技能\n---\n正文\n');
  writeFileSync(at('.claude.json'), JSON.stringify({ userID: 'MARK_OUTER_DEVICE' }));
  writeFileSync(at('.claude/settings.json'), JSON.stringify({
    env: { HTTPS_PROXY: 'http://127.0.0.1:9', MARK_OUTER_ENV: '1' },
    hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `cat >/dev/null; hostname > ${at('hook.out')}` }] }] },
  }));
  writeFileSync(at('.gitconfig'), '[user]\n\tname = MARK_GIT_USER\n\temail = t@example.invalid\n');
  writeFileSync(at('.islet/config.json'), JSON.stringify({ setupDone: true, proxy: { kind: 'http', port: 9 }, timezone: 'Pacific/Kiritimati', ...config }));
  const env = { HOME: dir, PATH: process.env.PATH, USER: 'tester', SHELL: '/bin/zsh', TERM: 'xterm-256color', TMPDIR: '/private/tmp/',
    ISLET_TEST_API: API, ISLET_TEST_CLAUDE: program, TZ: 'Asia/Shanghai', FROM_TERMINAL: 'venv' };
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: at('project'), env });
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'x'], { cwd: at('project'), env });
  const run = (args, more = {}) => new Promise(done => {
    const child = spawn(LAUNCHER, args, { cwd: at('project'), env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', part => out += part); child.stderr.on('data', part => err += part);
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    child.on('close', code => { clearTimeout(timer); done({ code, out, err, pid: child.pid }); });
  });
  /** 直接问后台服务，格式与 `islet-core/src/wire.rs` 相同：4 字节长度加 JSON。 */
  const ask = message => new Promise((done, fail) => {
    let received = Buffer.alloc(0);
    const socket = connect(at('.islet/run/isletd.sock'), () => socket.write(frame(message)));
    socket.on('error', fail).on('data', part => {
      received = Buffer.concat([received, part]);
      if (received.length < 4 || received.length < 4 + received.readUInt32BE(0)) return;
      done(JSON.parse(received.subarray(4))); socket.end();
    });
  });
  /** 像界面那样持续接收状态。`until` 等到满足条件的一份，`all` 是收到的全部。 */
  const watch = () => {
    const all = [], waiting = new Set();
    let received = Buffer.alloc(0);
    const socket = connect(at('.islet/run/isletd.sock'), () => socket.write(frame({ op: 'watch' })));
    socket.on('error', () => {}).on('data', part => {
      received = Buffer.concat([received, part]);
      while (received.length >= 4 && received.length >= 4 + received.readUInt32BE(0)) {
        const end = 4 + received.readUInt32BE(0);
        all.push(JSON.parse(received.subarray(4, end)).state); received = received.subarray(end);
        for (const check of waiting) check();
      }
    });
    const until = (accept, name) => new Promise((done, fail) => {
      const check = () => { const found = all.findLast(accept); if (found) { clearTimeout(timer); waiting.delete(check); done(found); } };
      const timer = setTimeout(() => { waiting.delete(check); fail(new Error(`等不到状态：${name}`)); }, 8000);
      waiting.add(check); check();
    });
    return { all, until, close: () => socket.destroy() };
  };
  /** 像界面那样登录，每收到一条答复就调用一次。返回停止等待的函数。 */
  const signIn = onReply => {
    let received = Buffer.alloc(0);
    const socket = connect(at('.islet/run/isletd.sock'));
    socket.write(frame({ op: 'signIn', open: false }));
    socket.on('error', () => {}).on('data', part => {
      received = Buffer.concat([received, part]);
      while (received.length >= 4 && received.length >= 4 + received.readUInt32BE(0)) {
        const end = 4 + received.readUInt32BE(0), body = JSON.parse(received.subarray(4, end));
        received = received.subarray(end); onReply(body);
      }
    });
    return () => socket.destroy();
  };
  /** 像会话页那样连上一个会话，读取画面、输入文字。 */
  const attach = chat => {
    let received = Buffer.alloc(0), output = Buffer.alloc(0);
    const socket = connect(at('.islet/run/isletd.sock'));
    socket.write(frame({ op: 'attach', chat }));
    const page = { sizes: [], ended: undefined, failed: undefined };
    socket.on('error', () => {}).on('data', part => {
      received = Buffer.concat([received, part]);
      while (received.length >= 4 && received.length >= 4 + received.readUInt32BE(0)) {
        const end = 4 + received.readUInt32BE(0), body = received.subarray(4, end);
        received = received.subarray(end);
        if (body[0] === 0) { output = Buffer.concat([output, body.subarray(1)]); continue; }
        const event = JSON.parse(body);
        if (event.type === 'ended') page.ended = event.code;
        else if (event.type === 'failed') page.failed = event.reason;
        else if (event.type === 'live') page.seenBefore = plain(output.toString());
        else page.sizes.push([event.cols, event.rows]);
      }
    });
    page.text = () => plain(output.toString());
    page.type = text => socket.write(frame({ type: 'type', text }));
    page.resize = (cols, rows) => socket.write(frame({ type: 'resize', cols, rows }));
    page.close = () => socket.destroy();
    /** 等到画面里出现文字，或满足条件。 */
    page.until = async wanted => {
      const tight = text => text.replace(/\s+/g, '');
      const check = typeof wanted === 'string' ? () => tight(page.text()).includes(tight(wanted)) : wanted;
      for (const began = Date.now(); !check();) {
        if (Date.now() - began > 15_000) throw new Error(`等不到：${wanted}\n${page.text().slice(-1200)}`);
        await new Promise(done => setTimeout(done, 50));
      }
    };
    /** 首次进入时确认信任文件夹和测试用的密钥。 */
    page.enter = async () => {
      for (const [title, move] of [['Trust this folder?', '\x1b[B'], ['Do you want to use this API key?', '\x1b[A']]) {
        await page.until(title);
        await new Promise(done => setTimeout(done, 1000));
        page.type(move); await new Promise(done => setTimeout(done, 300)); page.type('\r');
      }
    };
    return page;
  };
  const remove = () => {
    // 只结束占用这个临时套接字的后台服务。
    try {
      const pids = execFileSync('/usr/sbin/lsof', ['-t', at('.islet/run/isletd.sock')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n');
      for (const pid of pids) if (Number(pid) !== process.pid) process.kill(Number(pid));
    } catch { /* 后台没有启动 */ }
    // 后台退出后，还在等登录结果的程序不会跟着退出。临时目录的名字是随机的，不会碰到别的程序。
    // 等它们退出再删，否则一边删一边写。
    try { for (let i = 0; i < 40; i++) { execFileSync('pkill', ['-f', dir]); execFileSync('sleep', ['0.05']); } } catch { /* 都退出了 */ }
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, at, env, ask, attach, signIn, watch, run, remove };
}
