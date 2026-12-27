// 下载、核对、启用 Claude Code。下载服务是假的，程序用本机已安装的官方版本。运行：node --test tests/versions.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, readlinkSync, unlinkSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT, home, testClaude, TEST_VERSION as VERSION } from './fake.mjs';

const REAL = testClaude();
const sum = file => execFileSync('/usr/bin/shasum', ['-a', '256', file], { encoding: 'utf8' }).slice(0, 64);
const realSum = sum(REAL);
/** 版本号 → 提供的文件和清单里的校验值。 */
const RELEASES = {
  [VERSION]: [REAL, realSum],
  '9.0.1': [REAL, '0'.repeat(64)],
  '9.0.2': ['/bin/ls', sum('/bin/ls')],
  '9.0.3': [REAL, realSum],
};

/** 代替指定端口的代理：收到完整网址的请求，直接给出假的下载内容。 */
async function downloads() {
  const asked = [];
  const server = createServer((request, response) => {
    asked.push(request.url);
    const path = request.url.replace(/^http:\/\/downloads\.islet\.invalid(:80)?\/releases\//, '');
    if (path === 'latest') return response.end(`${VERSION}\n`);
    const [version, ...rest] = path.split('/'), release = RELEASES[version];
    if (release && rest.join('/') === 'manifest.json') return response.end(JSON.stringify({ version, platforms: { 'darwin-arm64': { checksum: release[1], size: 1 } } }));
    if (release && rest.join('/') === 'darwin-arm64/claude') return createReadStream(release[0]).pipe(response.writeHead(200, { 'content-length': statSync(release[0]).size }));
    response.writeHead(404).end();
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { asked, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

test('下载并启用新版本，不对的一律不启用', async () => {
  const proxy = await downloads(), user = home({ proxy: { kind: 'http', port: proxy.port } });
  const daemon = spawn(join(ROOT, 'target/debug/isletd'), { env: { HOME: user.dir, ISLET_TEST_DOWNLOADS: 'http://downloads.islet.invalid/releases' }, stdio: 'ignore' });
  const versions = (current, previous = null) => ({ type: 'claudeVersions', versions: { current, previous } });
  const failed = reason => ({ type: 'failed', reason });
  const install = version => user.ask({ op: 'installClaude', version });
  const own = { ISLET_TEST_CLAUDE: undefined };
  try {
    for (let i = 0; i < 100 && !existsSync(user.at('.islet/run/isletd.sock')); i++) await new Promise(done => setTimeout(done, 20));
    assert.deepEqual(await user.ask({ op: 'claudeVersions' }), versions(null));
    const missing = await user.run(['-p', 'hi'], own);
    assert.deepEqual([missing.code, missing.err], [1, '还没有安装 Claude Code。\n请在 Islet 设置的“更新”里安装。\n']);

    assert.deepEqual(await user.ask({ op: 'latestClaude' }), { type: 'latestClaude', version: VERSION });
    assert.deepEqual(await install(VERSION), versions(VERSION));
    assert.ok(proxy.asked.length === 3 && proxy.asked.every(url => url.startsWith('http://downloads.islet.invalid')), '都走指定端口');
    const program = user.at('.islet/versions/current/claude');
    assert.equal(statSync(program).mode & 0o777, 0o555, '只读');
    const shown = await user.run(['--version'], own);
    assert.deepEqual([shown.code, shown.out], [0, `${VERSION} (Claude Code)\n`], '启动器用的是安装好的这一份');

    unlinkSync(program);
    assert.deepEqual((await user.ask({ op: 'claudeVersions' })).versions, {current:VERSION, previous:null, broken:true}, '失效链接不得显示已安装');
    assert.deepEqual(await install(VERSION), versions(VERSION), '同版重新安装修复缺少程序');
    assert.deepEqual(await install('9.0.1'), failed('checksum'), '校验值不对');
    assert.deepEqual(await install('9.0.2'), failed('signature'), '不是官方签名');
    assert.deepEqual(await install('9.0.3'), failed('check'), '试运行时版本号对不上');
    assert.deepEqual(await install('9.0.4'), failed('download'), '没有这个版本');
    assert.deepEqual(await install('../2.1'), failed('version'));
    assert.deepEqual(await user.ask({ op: 'addClaude', version: '9.0.5', file: '/bin/ls' }), failed('signature'));
    assert.deepEqual(await user.ask({ op: 'rollBackClaude' }), failed('not-installed'), '没有上一版');
    proxy.close();
    assert.deepEqual(await install('9.0.1'), failed('download'), '端口断开时不改用 Mac 的网络');
    assert.equal(readlinkSync(user.at('.islet/versions/current')), VERSION, '失败后仍用原来的');
    assert.deepEqual(readdirSync(user.at('.islet/versions')).sort(), [VERSION, 'current'], '不留下载到一半和没通过的文件');

    const fake = await user.run(['-p', 'hi'], { ISLET_TEST_CLAUDE: '/bin/ls' });
    assert.deepEqual([fake.code, fake.err], [1, 'Claude Code 的签名不对，不是官方程序，没有启动。\n请在 Islet 设置的“更新”里重新安装。\n']);
  } finally { daemon.kill(); user.remove(); proxy.close(); }
});
