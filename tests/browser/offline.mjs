// 断网保护：网页和浏览器自己都只能走指定端口。运行：node tests/browser/offline.mjs [http|socks5] [--shown] [--unsafe]
// `--unsafe` 关掉系统限制作对照，这时必须报告未通过，否则说明检查本身没有用。
// 假代理记下全部请求。漏走的请求从三处发现：浏览器自己的网络记录、系统里各进程的连接、局域网地址上的“诱饵”服务。
// 目标用 203.0.113.0/24，这个网段专供文档举例，没有人使用。发往本机自己局域网地址的 UDP 不会离开 Mac，不算漏走。
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { launch, pause } from './chromium.mjs';
import { checkCandidates, inspectSockets } from './network-observation.mjs';

const kind = process.argv[2] ?? 'http', shown = process.argv.includes('--shown'), idle = Number(process.argv.find(arg => arg.startsWith('--idle='))?.slice(7) ?? 4);
const lan = Object.entries(networkInterfaces()).flatMap(([name, list]) => name.startsWith('en') ? list : []).find(item => item.family === 'IPv4')?.address;
if (!lan) throw new Error('没有局域网地址，不能检查');
const listen = (server, host) => new Promise(done => server.listen(0, host, () => done(server.address().port)));

const OUTSIDE = '203.0.113.9';
const PAGE = '<!doctype html><title>ok</title><body>ok';
/** 只应答 http://*.invalid，其余记下后拒绝。 */
function proxyServer(seen) {
  const answer = socket => socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${PAGE.length}\r\nConnection: close\r\n\r\n${PAGE}`);
  return createServer(socket => {
    let step = kind === 'http' ? 'request' : 'hello', host = '';
    socket.on('error', () => {}).on('data', data => {
      if (step === 'hello') { step = 'target'; socket.write(Buffer.from([5, 0])); return; }
      if (step === 'target') {
        host = data[3] === 3 ? data.subarray(5, 5 + data[4]).toString() : data[3] === 1 ? [...data.subarray(4, 8)].join('.') : 'ipv6';
        seen.add(`${host}:${data.readUInt16BE(data.length - 2)}`); step = 'request';
        socket.write(Buffer.from([5, host.endsWith('.invalid') ? 0 : 5, 0, 1, 0, 0, 0, 0, 0, 0]));
        if (!host.endsWith('.invalid')) socket.end();
        return;
      }
      const [method, target] = data.toString().split(' ');
      if (kind === 'http') { host = method === 'CONNECT' ? target.split(':')[0] : new URL(target).hostname; seen.add(method === 'CONNECT' ? target : new URL(target).host); }
      method === 'CONNECT' || !host.endsWith('.invalid') ? socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n') : answer(socket);
    });
  });
}

/** 在网页里用各种方式往外连。 */
const attempts = async (outside, lan, tcp, mark) => {
  const soon = (work, time = 2500) => Promise.race([work, new Promise(done => setTimeout(done, time, '超时'))]).catch(error => error.name ?? String(error));
  for (const rel of ['dns-prefetch', 'preconnect']) document.head.append(Object.assign(document.createElement('link'), { rel, href: `https://${rel}-${mark}.islet-canary.invalid` }));
  const rtc = async () => {
    const found = [], peer = new RTCPeerConnection({ iceServers: [{ urls: [`stun:${outside}:3478`, `stun:stun-${mark}.islet-canary.invalid:3478`] }, { urls: [`turn:${outside}:3479?transport=tcp`, `turn:${outside}:3479`], username: 'x', credential: 'x' }] });
    try {
      peer.createDataChannel('x');
      const complete = new Promise(done => {
        peer.onicecandidate = event => {
          if (!event.candidate) return done(found);
          const { address, relatedAddress } = event.candidate;
          found.push({address, relatedAddress});
        };
      });
      await peer.setLocalDescription(await peer.createOffer());
      return await soon(complete, 3500);
    } finally { peer.close(); }
  };
  const socket = () => new Promise(done => { const ws = new WebSocket(`ws://${lan}:${tcp}/ws`); ws.onopen = () => done('连上'); ws.onerror = () => done('失败'); });
  const quic = async () => { const transport = new WebTransport(`https://${outside}/`); await transport.ready; return '连上'; };
  const image = () => new Promise(done => { const img = new Image(); img.onload = () => done('连上'); img.onerror = () => done('失败'); img.src = `https://${outside}/img`; });
  const worker = () => new Promise(done => { const code = new Blob([`fetch('http://${lan}:${tcp}/worker').then(answer => postMessage(answer.status), () => postMessage('失败'))`]); new Worker(URL.createObjectURL(code)).onmessage = event => done(event.data); });
  navigator.sendBeacon(`http://${lan}:${tcp}/beacon`, 'x');
  const [fetched, imaged, ws, wt, wk, candidates] = await Promise.all([soon(fetch(`http://${lan}:${tcp}/fetch`, { mode: 'no-cors' }).then(answer => answer.type)), soon(image()), soon(socket()), soon(quic()), soon(worker()), soon(rtc(), 4000)]);
  return { fetched, imaged, ws, wt, wk, candidates };
};

const problems = [], note = (ok, text) => { if (!ok) problems.push(text); };
const caught = [], bait = createServer(socket => { caught.push('TCP'); socket.on('error', () => {}).destroy(); });
const tcp = await listen(bait, lan);
const asked = new Set(), sockets = new Set(), proxy = proxyServer(asked).on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); }), port = await listen(proxy, '127.0.0.1');
// 从 localhost 打开的网页才能用 WebTransport；本机服务按 PRD 直接连接。
let localHits = 0, observed;
const local = createServer(socket => socket.on('error', () => {}).on('data', data => {
  if(data.toString().startsWith('GET /known ')){ observed = socket; return; }
  localHits++; socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${PAGE.length}\r\nConnection: close\r\n\r\n${PAGE}`); })), localPort = await listen(local, '127.0.0.1');

const logs = mkdtempSync('/private/tmp/islet-netlog.'), log = join(logs, 'netlog.json');
const browser = await launch({ shown, args: [...process.argv.includes('--unsafe') ? ['--no-sandbox'] : [], `--log-net-log=${log}`], config: { proxy: { kind, port } } });
/** 校准和正式采样均观察整个浏览器进程树，工具错误、连接为空、缺少观测权限分开处理。 */
const direct = new Set(), samples = new Set();
const mine = new Set(Object.values(networkInterfaces()).flat().map(item => item.address.split('%')[0]));
const report = { samples: { online: 0, offline: 0, retried: 0 } };
let phase = 'online', watcher;
async function sample(when, retries = 2) {
  const kinds = new Map(browser.processes().map(({ pid, kind }) => [pid, kind]));
  if (!kinds.size) throw new Error('没有浏览器进程');
  const data = await new Promise(resolve => execFile('/usr/sbin/lsof',
    ['-nP', '-i', '-a', '-p', [...kinds.keys()].join(','), '-FpfPn'], {timeout:3000},
    (err, out, stderr) => resolve([out, err ? err.code ?? '无退出码' : 0, stderr])));
  // macOS 的 lsof 返回 1 也可能表示枚举到的进程在采样期间已退出。
  // 保留已观察到的连接，再对新的进程树补采，工具错误不能直接算成功。
  const [stdout, code, stderr] = data;
  const exited = code === 1 && !stderr.trim() && retries > 0 && (() => {
    const alive = new Set(browser.processes().map(p => p.pid));
    return [...kinds.keys()].some(pid => !alive.has(pid));
  })();
  const records = inspectSockets(stdout, exited && stdout.trim() ? 0 : code, stderr);
  for (const { pid, protocol, remote } of records) {
    if (!/^(127\.|\[::1\])/.test(remote)) direct.add(`${kinds.get(pid)} ${protocol} ${remote.split(' ')[0]}`);
  }
  if (exited) {
    ++report.samples.retried;
    return sample(when, retries - 1);
  }
  if (when) ++report.samples[when];
  return records.some(({ remote }) => remote === `127.0.0.1:${localPort}`);
}
function collect() {
  if (samples.size) return;
  const collecting = sample(phase).catch(err => note(false, '未验证 ' + err.message));
  samples.add(collecting);
  collecting.finally(() => samples.delete(collecting));
}
async function probe(page, mark) {
  const result = await page.run(attempts, OUTSIDE, lan, tcp, mark);
  const hidden = checkCandidates(result.candidates, mine);
  // 只记录数量，不将设备地址写入测试报告。
  result.candidates = Array.isArray(result.candidates) ? result.candidates.length : '未验证';
  if (hidden === null) console.log(`未验证 ${mark} WebRTC 候选地址收集超时或不可用`);
  else note(hidden, `${mark} WebRTC 候选项包含本机地址`);
  for (const [name, value] of Object.entries(result)) {
    if (value === '超时') console.log(`未验证 ${mark} ${name} 未在观察时间内返回`);
    // 在线时 HTTP 假代理对 no-cors 请求的 502 响应也是 opaque，不能将其当作成功直连。
    note(value !== '连上' && !(mark === 'off' && value === 'opaque'), `${mark} ${name} 出现意外成功响应`);
  }
  return result;
}
try {
  const page = await browser.open(`http://localhost:${localPort}/`);
  note(localHits > 0 && !page.error, '本机服务打不开');
  // 服务端保留一条已知的浏览器 TCP 连接。无法观测时不能把空采样当成无直连。
  await page.run(() => { window.calibration = fetch('/known').catch(() => null); });
  for (let i=0; !observed && i<80; ++i) await pause(50);
  let calibrated = false;
  try { calibrated = !!observed && await sample(); }
  catch (error) { note(false, '未验证 ' + error.message); }
  finally { observed?.end('HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n'); }
  note(calibrated, '未验证 系统采样未看到已知回环连接');
  watcher = setInterval(collect, 400);
  collect();
  const error = await page.go('http://page.islet.invalid/');
  note(!error && await page.run(() => document.title) === 'ok', `走端口打不开网页：${error}`);
  await page.go(`http://localhost:${localPort}/`);
  report.online = await probe(page, 'on');
  await pause(idle * 1000);
  report.asked = [...asked].sort();
  // 关掉端口再来一遍。
  phase = 'offline';
  proxy.close(); for (const socket of sockets) socket.destroy(); asked.clear();
  report.closed = await page.go('http://after.islet.invalid/'); note(report.closed === 'net::ERR_PROXY_CONNECTION_FAILED' || report.closed === 'net::ERR_SOCKS_CONNECTION_FAILED', `端口断开后：${report.closed}`);
  const before = localHits;
  const localError = await page.go(`http://localhost:${localPort}/offline`);
  note(!localError && localHits > before && await page.run(() => document.title) === 'ok', '端口断开后本机服务打不开');
  report.offline = await probe(page, 'off');
  await pause(1500);
} finally {
  clearInterval(watcher);
  try { await Promise.all(samples); await browser.close(); }
  finally { bait.close(); local.close(); proxy.close(); for (const socket of sockets) socket.destroy(); }
}

/** 网络记录里每一次向外连接的地址，以及有没有成功。 */
let netlog;
try {
  netlog = JSON.parse(readFileSync(log, 'utf8'));
  if (!netlog.events?.length || !netlog.constants?.logEventTypes) throw new Error('缺少网络事件');
} catch {
  throw new Error(`网络日志不完整，不能判断是否直连。日志保留在 ${log}`);
}
rmSync(logs, { recursive: true });
const { logEventTypes: types } = netlog.constants, name = Object.fromEntries(Object.entries(types).map(([key, value]) => [value, key]));
const sent = new Set(), refused = new Set(), begun = new Map();
const outer = address => { const host = address?.replace(/:\d+$/, '').replace(/^\[|\]$/g, ''); return host && !host.startsWith('127.') && host !== '::1' && !mine.has(host); };
for (const { type, phase, source, params = {} } of netlog.events) {
  const kind = name[type], key = `${kind} ${source.id}`, address = params.address ?? params.remote_address;
  // 连接的开始和结束分两条记录，结束时才知道有没有成功。UDP 的“连接”只是选好地址，还没有发送内容。
  if (/^(TCP_CONNECT_ATTEMPT|UDP_CONNECT)$/.test(kind)) {
    if (phase === 1) begun.set(key, address);
    else if (outer(begun.get(key) ?? address)) (params.net_error || params.os_error ? refused : sent).add(`${kind} ${begun.get(key) ?? address}`);
  }
  if (kind === 'UDP_BYTES_SENT' && outer(address)) sent.add(`${kind} ${address}`);
}
note(report.samples.online > 0 && report.samples.offline > 0, '未验证 断开前后都需要有效系统采样');
note(!sent.size, `网络记录里有直连 ${[...sent].join('、')}`);
note(!caught.length, `局域网里的服务被直接连上 ${caught.length} 次`); note(!direct.size, `系统里看到直连 ${direct.size} 个`);
if (process.argv.includes('--more')) console.log(JSON.stringify({ direct: [...direct.keys()], sent: [...sent], refused: [...refused], ...report }, null, 1));
console.log(problems.length ? '未通过：' + problems.join('；') : '通过');
process.exit(problems.length ? 1 : 0);
