// 在临时目录用本机签名的小型应用包演练，测试不联网、不开浏览器，也不接触已安装的应用。
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const update = join(root, 'scripts/update.sh'), rollback = join(root, 'scripts/rollback.sh');
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text, { mode: 0o755 }); };
const plist = fields => `<plist version="1.0"><dict>${Object.entries(fields).map(([key, value]) => `<key>${key}</key><string>${value}</string>`).join('')}</dict></plist>`;
const read = app => readFileSync(join(app, 'Contents/Resources/ui/index.html'), 'utf8');

function fixture(folder, version, program = '/usr/bin/true', engine = program) {
  const app = join(folder, 'Islet.app'), at = name => join(app, 'Contents', name);
  const framework = 'Frameworks/Islet Framework.framework';
  for (const name of ['MacOS/Islet', 'Helpers/isletd', 'Helpers/islet-claude', 'Helpers/islet-exec', `${framework}/Islet Framework`]) {
    mkdirSync(dirname(at(name)), { recursive: true }); copyFileSync(name.startsWith(framework) ? engine : program, at(name));
  }
  put(at(`${framework}/Resources/Info.plist`), plist({ CFBundlePackageType: 'FMWK', CFBundleIdentifier: 'app.islet.browser.framework', CFBundleExecutable: 'Islet Framework', CFBundleVersion: '1', CFBundleShortVersionString: version }));
  put(at('Info.plist'), plist({ CFBundlePackageType: 'APPL', CFBundleIdentifier: 'app.islet.browser', CFBundleExecutable: 'Islet', CFBundleVersion: '1', CFBundleShortVersionString: version }));
  put(at('Resources/ui/index.html'), version); put(at('Resources/ui/offline.html'), 'offline');
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--timestamp=none', '--sign', '-', app], { stdio: 'pipe' });
  return app;
}

function scene(name, run) {
  test(name, () => {
    const base = join(root, 'out/independent/update'); mkdirSync(base, { recursive: true });
    const dir = mkdtempSync(join(base, 'test.')), at = (...parts) => join(dir, ...parts);
    const env = { ...process.env, HOME: dir, CHROMIUM_ROOT: at('tools'), GIT_CEILING_DIRECTORIES: dir };
    const invoke = (success, ...args) => {
      const [file, ...rest] = args;
      const result = spawnSync(file, rest, { encoding: 'utf8', timeout: 15_000, env });
      if (result.error) throw result.error;
      assert.equal(result.status === 0, success, args.join(' ') + '\n' + result.stdout + result.stderr);
      return result.stdout + result.stderr;
    };
    try { run({ at, ok: (...args) => invoke(true, ...args), refuse: (...args) => invoke(false, ...args) }); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

scene('合并冲突停在编译前，保留原始文件和版本，修复后可继续', ({ at, ok, refuse }) => {
  // 下载和耗时的编译用本机夹具代替，版本核对、补丁、打包复制、签名与检查走真实脚本。
  const version = '159.0.1.2', work = at('out/update', version), build = at('scripts/update.sh');
  const patch = 'chromium/patches/example.patch';
  const change = from => `--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-${from}\n+patched\n`;
  const sample = fixture(at('sample'), version);
  put(build, readFileSync(update)); put(at('tools/depot_tools/gclient'), '#!/bin/zsh\nexit 1\n');
  for (const file of ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'rustfmt.toml', 'crates/x', 'ui/x', 'tests/x']) put(at(file), '');
  for (const file of ['newtab.png', 'dark-newtab.png']) put(at('design/v8/frames', file), 'sample');
  put(at('tests/test-program.mjs'), '');
  put(at('tests/browser/packaged.mjs'), `import { existsSync } from 'node:fs';
    if (!existsSync(process.env.ISLET_CHROMIUM) || !process.env.ISLET_CHROMIUM.includes('/stage.')) process.exit(1);`);
  put(at('chromium/version'), '158.0.1.2'); put(at(patch), change('wrong'));
  const script = (name, text) => put(at(`scripts/${name}.sh`), `#!/bin/zsh\nset -eu\n${text}\n`);
  script('fetch', 'mkdir -p "$CHROMIUM_ROOT/src/chrome"\nprint -l MAJOR=159 MINOR=0 BUILD=1 PATCH=2 > "$CHROMIUM_ROOT/src/chrome/VERSION"\necho original > "$CHROMIUM_ROOT/src/example.txt"');
  script('build', `mkdir -p "$CHROMIUM_ROOT/src/out/dev"\ncp -R "${sample}" "$CHROMIUM_ROOT/src/out/dev/"`);
  for (const name of ['test', 'bundle']) script(name, '[[ $(<"$CHROMIUM_ROOT/src/example.txt") == patched ]]');
  script('test-browser', '[[ -s design/v8/frames/newtab.png && -s design/v8/frames/dark-newtab.png ]]');
  assert.match(refuse(build, 'build', version), /example\.txt/);
  assert.equal(readFileSync(join(work, 'chromium/src/example.txt'), 'utf8').trim(), 'original');
  assert.ok(!existsSync(join(work, 'chromium/src/out')));
  put(join(work, 'project', patch), change('original'));
  ok(build, 'build', version, '--resume');
  assert.equal(read(join(work, 'Islet.app')), version);
  assert.equal(readFileSync(at('chromium/version'), 'utf8'), '158.0.1.2');
  assert.equal(readFileSync(at(patch), 'utf8'), change('wrong'));
  refuse(build, 'build', version); refuse(build, 'build', '../158.0.0.1');
});

// 不下载 Chromium，不执行测试应用。复制、内核校验、替换助手和界面、签名、发布都走真实脚本。
function liteProject({ at, ok }) {
  const version = '159.0.1.2', script = at('scripts/update.sh'), kernel = at('scripts/lite-kernel.mjs');
  for (const file of ['update.sh', 'bundle.sh', 'lite-kernel.mjs']) put(at('scripts', file), readFileSync(join(root, 'scripts', file)));
  const binary = code => {
    const file = at(`program-${code}`);
    put(file + '.c', `int main(void) { return ${code}; }\n`);
    ok('/usr/bin/clang', '-arch', 'arm64', file + '.c', '-o', file);
    return file;
  };
  const program = binary(0);
  const base = fixture(at('原来 安装'), version, program);
  const other = fixture(at('其他内核'), version, program, binary(1));
  const bindings = at('ui/src/browser/page.mojom-webui.ts'), patch = at('chromium/patches/test.patch');
  put(at('chromium/version'), version);
  put(bindings, 'bindings'); put(patch, 'patch');
  put(at('scripts/installer/kernel.json'), ok(process.execPath, kernel, '--describe', base));
  put(at('ui/src/offline.html'), 'offline {{FONT}}'); put(at('ui/src/nfc/assets/manrope-latin.woff2'), 'font');
  const mock = (name, text) => put(at(name), `#!/bin/zsh\nset -eu\n${text}\n`);
  mock('.cargo/bin/cargo', `[[ " $* " == *" --release "* && " $* " == *" --offline "* && " $* " == *" --locked "* ]]
    bin=target/aarch64-apple-darwin/release
    mkdir -p "$bin"
    for name in isletd islet-claude islet-exec; do cp program-1 "$bin/$name"; done`);
  mock('ui/node_modules/.bin/tsc', '[[ $1 == --noEmit ]]');
  mock('ui/node_modules/.bin/vite', `while [[ $1 != --outDir ]]; do shift; done
    mkdir -p "$2"; cp src/input.html "$2/index.html"`);
  put(at('tests/test-program.mjs'), '');
  put(at('tests/browser/packaged.mjs'), `import { existsSync } from 'node:fs';
    if (!existsSync(process.env.ISLET_CHROMIUM) || !process.env.ISLET_CHROMIUM.includes('/dist/.islet-lite.')) throw Error('测试目标错误');
    if (existsSync('fail-check')) throw Error('模拟候选包自检失败');`);
  const image = `Islet-${version}-arm64.dmg`;
  mock('scripts/dmg.sh', `cp "$1/Contents/Resources/ui/index.html" "$2/${image}"`);
  put(at('ui/src/input.html'), '第一版');
  return { script, version, base, other, bindings, patch, image };
}

scene('轻量打包无需 Chromium 源码，重复生成保留旧包和镜像', env => {
  const { at, ok } = env;
  const { script, version, base, image } = liteProject(env);
  const previous = at('原来 安装/.Islet.previous.app/marker');
  put(previous, '备份'); put(at('dist', image), '已有镜像');
  const outputs = () => readdirSync(at('dist')).filter(name => name !== image);
  ok(script, 'lite', base);
  assert.equal(outputs().length, 1);
  const [first] = outputs();
  put(at('ui/src/input.html'), '第二版');
  ok(at('scripts/bundle.sh'), '--lite', base);
  assert.equal(outputs().length, 2);
  for (const folder of outputs()) {
    const dir = at('dist', folder), app = join(dir, 'Islet.app'), expected = folder === first ? '第一版' : '第二版';
    assert.ok(folder.startsWith(`Islet-${version}-`));
    ok(script, 'check', app);
    assert.equal(read(app), expected);
    for (const name of ['isletd', 'islet-claude', 'islet-exec']) {
      const helper = join('Contents/Helpers', name);
      assert.notDeepEqual(readFileSync(join(app, helper)), readFileSync(join(base, helper)), `${name} 应已更新`);
    }
    assert.equal(readFileSync(join(app, 'Contents/Resources/ui/offline.html'), 'utf8'), 'offline Zm9udA==');
    assert.equal(readFileSync(join(dir, image), 'utf8'), expected);
    const digest = createHash('sha256').update(expected).digest('hex');
    assert.equal(readFileSync(join(dir, 'SHA256SUMS'), 'utf8'), `${digest}  ${image}\n`);
  }
  assert.ok(!existsSync(at('tools/src')));
  assert.equal(readFileSync(at('dist', image), 'utf8'), '已有镜像');
  assert.equal(readFileSync(previous, 'utf8'), '备份');
  assert.equal(read(base), version);
  ok(script, 'check', base);
});

scene('轻量打包拒绝版本、绑定、补丁及同版内核错配，自检失败不发布也不留下临时包', env => {
  const { at, ok, refuse } = env;
  const { script, base, other, bindings, patch } = liteProject(env);
  for (const [path, reason] of [[at('chromium/version'), /Chromium/], [bindings, /Mojo/], [patch, /补丁/]]) {
    const original = readFileSync(path);
    put(path, '158.0.1.1');
    assert.match(refuse(script, 'lite', base), reason);
    put(path, original);
  }
  assert.match(refuse(script, 'lite', other), /内核文件/);
  symlinkSync('原来 安装', at('dist'));
  assert.match(refuse(script, 'lite', base), /链接目录/);
  rmSync(at('dist'));
  assert.ok(!existsSync(at('target')), '不兼容时不能开始编译');
  put(at('fail-check'), '');
  assert.match(refuse(script, 'lite', base), /模拟候选包自检失败/);
  assert.deepEqual(readdirSync(at('dist')), []);
  ok(script, 'check', base);
});

scene('跨版本替换、轮换备份、回退后原资料不变', ({ at, ok, refuse }) => {
  const live = fixture(at('安装 目录'), '158.0.1.1'), previous = at('安装 目录/.Islet.previous.app');
  const candidate = fixture(at('候选'), '159.0.1.2'), newer = fixture(at('下一版'), '159.0.1.3');
  const files = ['.islet/config.json', '.claude/projects/demo/chat.jsonl', 'Library/Application Support/Islet/Default/Preferences'];
  for (const file of files) put(at(file), '原来的数据');
  refuse(rollback, live); ok(update, 'install', candidate, live);
  assert.equal(read(live), '159.0.1.2'); assert.equal(read(previous), '158.0.1.1');
  ok(update, 'install', newer, live); assert.equal(read(previous), '159.0.1.2');
  refuse(update, 'install', candidate, live); assert.equal(read(live), '159.0.1.3');
  ok(rollback, live); assert.equal(read(live), '159.0.1.2'); assert.equal(read(previous), '159.0.1.3');
  ok(update, 'check', live);
  for (const file of files) assert.equal(readFileSync(at(file), 'utf8'), '原来的数据');
});

scene('拒绝活动、篡改和链接目标，损坏的当前版仍可退回', ({ at, ok, refuse }) => {
  const live = fixture(at('live'), '158.0.1.1'), candidate = fixture(at('next'), '159.0.1.2');
  const backup = at('live/.Islet.previous.app');
  const fd = openSync(join(live, 'Contents/MacOS/Islet'), 'r');
  try { assert.match(refuse(update, 'install', candidate, live), /正在使用|仍在使用/); } finally { closeSync(fd); }
  symlinkSync(candidate, backup); refuse(update, 'install', candidate, live); rmSync(backup);
  symlinkSync(live, at('Islet.app')); refuse(update, 'install', candidate, at('Islet.app'));
  assert.equal(read(live), '158.0.1.1');
  ok(update, 'install', candidate, live);
  put(join(candidate, 'Contents/Resources/ui/index.html'), 'bad');
  refuse(update, 'install', candidate, live);
  assert.equal(read(live), '159.0.1.2'); assert.equal(read(backup), '158.0.1.1');
  put(join(live, 'Contents/Resources/ui/index.html'), 'damaged');
  ok(rollback, live); assert.equal(read(live), '158.0.1.1');
  refuse(rollback, live); assert.equal(read(live), '158.0.1.1');
});
