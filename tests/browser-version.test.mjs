// 只在本机模拟版本服务和指定的代理端口。不会向真实的版本服务转发请求。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import { daemon, home } from './fake.mjs';

const current = readFileSync(new URL('../chromium/version', import.meta.url), 'utf8').trim();
const next = BigInt(current.split('.')[0]) + 1n;
const endpoint = 'http://history.islet.invalid/versions';
const expected = (latest, behind) => ({ type: 'browserVersions', current, latest, behind });
const failed = { type: 'failed', reason: 'download' };
const page = (versions, nextPageToken) => ({ versions: versions.map(version => ({ version })), nextPageToken });

/** 所有 HTTP 和 HTTPS 连接只记录地址，响应由当前用例决定。 */
function scene(name, check, official = false) {
  test(name, { timeout: 20_000 }, async () => {
    const requests = [], tunnels = [], queue = [];
    const server = createServer((request, response) => {
      requests.push(new URL(request.url, 'http://unexpected.invalid'));
      const result = queue.shift() ?? { status: 500 };
      response.writeHead(result.status ?? 200).end(JSON.stringify(result));
    });
    server.on('connect', (req, socket) => {
      tunnels.push(req.url);
      socket.on('error', () => {}).end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const user = home({ proxy: { kind: 'http', port: server.address().port } });
    const service = await daemon(user, official ? {} : { ISLET_TEST_BROWSER_HISTORY: endpoint });
    const ask = (check = true) => user.ask({ op: 'browserVersions', check });
    const close = () => { server.closeAllConnections(); server.close(); };
    try {
      await check({ ask, requests, tunnels, queue, close });
      assert.ok(requests.every(url => url.origin + url.pathname === endpoint), '向指定端口发送完整网址');
      assert.equal(queue.length, 0, '所有模拟响应均已读取');
    } finally { close(); service.kill(); user.remove(); }
  });
}

scene('只读本机版本不联网，点击检查才通过指定端口请求官方域名', async ({ ask, requests, tunnels }) => {
  assert.deepEqual(await ask(false), expected(null, null));
  assert.deepEqual([requests, tunnels], [[], []]);
  assert.deepEqual(await ask(), failed);
  assert.deepEqual(tunnels, ['versionhistory.googleapis.com:443']);
}, true);

scene('完整翻页，按四段数字排序、跨页去重，分页参数单独编码', async ({ ask, requests, queue }) => {
  const first = `${next}.0.10.9`, second = `${next}.0.10.10`, last = `${next}.0.100.1`;
  const token = 'a+/b= &order=none';
  queue.push(page([second, first, current], token), page([last, first, '1.0.0.0']));
  assert.deepEqual(await ask(), expected(last, 3));
  assert.equal(requests.length, 2);
  assert.deepEqual([...requests[1].searchParams], [['pageSize', '1000'], ['pageToken', token]]);
  assert.deepEqual(await ask(false), expected(null, null));
  assert.equal(requests.length, 2, '打开页面不重新请求');
  queue.push(page([current, '1.0.0.0', current]));
  assert.deepEqual(await ask(), expected(current, 0));
});

scene('清单损坏、分页中断、重复分页或端口断开时不能显示最新', async ({ ask, queue, close }) => {
  for (const malformed of [{}, page([]), page(['1.0.1']), page(['1.0.-1.0']), page([current, '1.2.3.4.5']),
    page([current], 'unsafe\nmarker'), { ...page([current]), status: 302 }]) {
    queue.push(malformed);
    assert.deepEqual(await ask(), failed);
  }
  queue.push(page([current], 'next'), { status: 503 });
  assert.deepEqual(await ask(), failed);
  queue.push(page([current], 'repeat'), page(['1.0.0.0'], 'repeat'));
  assert.deepEqual(await ask(), failed);
  close();
  assert.deepEqual(await ask(), failed);
  assert.deepEqual(await ask(false), expected(null, null));
});
