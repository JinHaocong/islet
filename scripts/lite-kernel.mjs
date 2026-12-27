// 轻量打包只能复用已验收的内核和同一套 Mojo 绑定。--describe 只打印数据，不更新基准。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const baseline = new URL('./installer/kernel.json', import.meta.url);
const bindings = 'ui/src/browser/page.mojom-webui.ts';
const tool = (name, ...args) => execFileSync('/usr/bin/' + name, args, { encoding: 'utf8' }).trim();
const versionOf = folder => tool('plutil', '-extract', 'CFBundleShortVersionString', 'raw', join(folder, 'Info.plist'));

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// 文件名和内容一起计入，能发现新增、删除、改名的补丁和原生资源。
async function nativeInputs() {
  const hash = createHash('sha256');
  async function visit(path) {
    const file = join(root, path), stat = lstatSync(file);
    if (stat.isDirectory()) {
      for (const name of readdirSync(file).sort()) if (name !== '.DS_Store') await visit(`${path}/${name}`);
    } else {
      if (!stat.isFile()) throw Error(`原生输入不是普通文件 ${path}`);
      hash.update(path + '\0' + await digest(file) + '\0');
    }
  }
  await visit('chromium');
  return hash.digest('hex');
}

async function describe(app) {
  const contents = join(realpathSync(app), 'Contents');
  // 复制前后均检查写入目标。包内合法的 Framework 链接仍由 update.sh check 检查。
  for (const dir of ['Helpers', 'Resources/ui', 'MacOS', '_CodeSignature']) {
    const dest = join(contents, dir);
    if (realpathSync(dest) !== dest || !lstatSync(dest).isDirectory()) throw Error(`无效的包内目录 ${dir}`);
  }
  const version = readFileSync(join(root, 'chromium/version'), 'utf8').trim();
  const framework = join(contents, 'Frameworks/Islet Framework.framework');
  const engine = join(framework, 'Islet Framework');
  if (versionOf(contents) !== version || versionOf(join(framework, 'Resources')) !== version) {
    throw Error(`应用和框架都应使用 Chromium ${version}`);
  }
  for (const binary of [join(contents, 'MacOS/Islet'), engine]) {
    if (tool('lipo', '-archs', binary) !== 'arm64') throw Error('需要 Apple 芯片版的 Islet');
  }
  return { version, native: await nativeInputs(), bindings: await digest(join(root, bindings)), framework: await digest(engine) };
}

try {
  const [mode, app, extra] = process.argv.slice(2);
  if (!['--describe', '--check'].includes(mode) || !app || extra) throw Error('用法：node scripts/lite-kernel.mjs --check|--describe Islet.app');
  const current = await describe(resolve(app));
  if (mode === '--describe') console.log(JSON.stringify(current, null, 2));
  else {
    const saved = JSON.parse(readFileSync(baseline, 'utf8'));
    const labels = { version: 'Chromium 版本', native: '原生源码、资源、编译参数或补丁', bindings: 'Mojo 页面绑定', framework: '浏览器内核文件' };
    for (const [key, label] of Object.entries(labels)) {
      if (current[key] !== saved[key]) throw Error(`${label}与已验收的内核不匹配`);
    }
  }
} catch (error) {
  console.error(`停止轻量打包：${error.message}。请使用匹配的应用与绑定，原生改动请走完整构建。`);
  process.exitCode = 1;
}
