// 在独立的系统 Terminal 或 Ghostty 窗口跑四种场景。只操作本次创建的进程和窗口。
// node tests/terminal-native.mjs [输出目录] [--paste-image] [--ghostty]。截图需要已有的屏幕录制权限。
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { daemon, LAUNCHER, ROOT } from './fake.mjs';
import { sample } from './sample.mjs';
import { pause, plain } from './terminal.mjs';

const options = process.argv.slice(2);
const ghostty = options.includes('--ghostty');
const terminalName = ghostty ? 'Ghostty' : '系统 Terminal';

/** 仅为测试窗口开启 CSI 8 变更行列数，忽略默认配置和保存的窗口，不接触系统剪贴板。 */
function launchGhostty(dir) {
  return spawn('/Applications/Ghostty.app/Contents/MacOS/ghostty', [
    '--config-default-files=false', '--window-save-state=never', '--auto-update=off',
    '--clipboard-read=deny', '--clipboard-write=deny', '--vt-window-resize-allowed=true',
    '--window-width=100', '--window-height=30', `--working-directory=${dir}`, '-e', join(dir, 'runner'),
  ], { cwd: dir, stdio: 'ignore', env: {
    HOME: dir, CFFIXED_USER_HOME: dir, XDG_CONFIG_HOME: join(dir, '.config'), TMPDIR: dir + '/',
    ZDOTDIR: dir, SHELL: '/bin/zsh', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8',
  } });
}

// 仅给新进程传一次性启动选项，不通过 AppleScript 申请控制 Terminal 的权限。
const swift = `import Cocoa
let home = CommandLine.arguments[1]
if !CGPreflightScreenCaptureAccess() { fputs("缺少屏幕录制权限，未启动终端\\n", stderr); exit(1) }
if CommandLine.arguments.count > 2 {
  let pid = pid_t(CommandLine.arguments[2])!
  let windows = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String:Any]] ?? []
  for w in windows where w[kCGWindowOwnerPID as String] as? pid_t == pid && w[kCGWindowLayer as String] as? Int == 0 {
    if let number = w[kCGWindowNumber as String] as? Int,
       let bounds = w[kCGWindowBounds as String] as? [String:Any],
       let width = bounds["Width"] as? Int, let height = bounds["Height"] as? Int,
       width > 600 && height > 350 { print(number) }
  }
  exit(0)
}
let options = NSWorkspace.OpenConfiguration()
options.activates = false
options.addsToRecentItems = false
options.promptsUserIfNeeded = false
options.createsNewApplicationInstance = true
options.arguments = ["-NSQuitAlwaysKeepsWindows", "NO", "-ApplePersistenceIgnoreState", "YES", "-Shell", home + "/runner", "-StartupAction", "0", "-Startup Window Settings", "Basic", "-Default Window Settings", "Basic"]
options.environment = ["HOME":home, "ZDOTDIR":home, "PATH":"/usr/bin:/bin:/usr/sbin:/sbin", "CFFIXED_USER_HOME":home, "SHELL":"/bin/zsh", "LANG":"en_US.UTF-8", "SHELL_SESSIONS_DISABLE":"1"]
NSWorkspace.shared.openApplication(at: URL(fileURLWithPath:"/System/Applications/Utilities/Terminal.app"), configuration:options) { app, error in
  if let app = app { print(app.processIdentifier); exit(0) }
  fputs("无法启动系统终端\\n", stderr); exit(1)
}
RunLoop.main.run()`;

// 子伪终端只接收临时目录里的测试按键，输出原样送到系统 Terminal，实际窗口尺寸由 SIGWINCH 同步。
const driver = String.raw`import os, pty, select, signal, sys, termios, tty, time, fcntl, struct
assert os.isatty(0) and os.isatty(1)
assert os.environ.get('TERM_PROGRAM') == '${ghostty ? 'ghostty' : 'Apple_Terminal'}'
root = os.environ['HOME']
os.chdir(root + '/MyProject/my-blog')
pid, fd = pty.fork()
if pid == 0: os.execv('/bin/zsh', ['-zsh', '-i'])
def resize(*args):
    size = fcntl.ioctl(0, termios.TIOCGWINSZ, bytes(8))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, size)
    with open(root+'/sizes','a') as sizes: print(*struct.unpack('HHHH', size)[:2], file=sizes)
signal.signal(signal.SIGWINCH, resize)
original = termios.tcgetattr(0)
tty.setraw(0)
resize()
os.write(1, b'\x1bc\x1b[8;38;126t')
end = time.monotonic()+55
try:
    with open(root+'/in','rb',0) as keys, open(root+'/out','wb',0) as screen:
        while time.monotonic()<end and not os.path.exists(root+'/stop'):
            r,_,_ = select.select([fd],[],[],.03)
            if fd in r:
                try: data = os.read(fd,65536)
                except OSError: break
                if not data: break
                screen.write(data); os.write(1,data)
            data = keys.read(4096)
            if data:
                if data == b'\x00': os.write(1,b'\x1b[8;26;90t')
                else: os.write(fd,data)
finally:
    termios.tcsetattr(0,termios.TCSANOW,original)
    os.close(fd)
    open(root+'/stopped','w').close()`;

const dest = resolve(options.find(arg => !arg.startsWith('--')) ?? join(ROOT, 'out/independent', ghostty ? 'ghostty' : 'terminal'));
const tools = mkdtempSync('/private/tmp/islet-tty.');
const helper = join(tools, 'terminal');
const read = file => existsSync(file) ? readFileSync(file, 'utf8') : '';
const log = text => { console.log(text); appendFileSync(join(dest, 'native.log'), text + '\n'); };
async function scenario(name) {
  const { user, env, proxy } = await sample({ login: 'https://claude.invalid/login' });
  const { dir, at } = user;
  let pid, service, instance;
  const screen = () => plain(read(at('out')));
  const wait = async (check, why, limit = 12000) => {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > limit) throw new Error(`${name} 等不到${why} ${screen().replace(/\s+/g, ' ').slice(-420)}`);
      await pause(60);
    }
  };
  const key = text => appendFileSync(at('in'), text);
  const enter = async text => { key(text); await pause(300); key('\r'); };
  const snap = async suffix => {
    await pause(400);
    const window = execFileSync(helper, [dir, pid], { encoding: 'utf8' }).trim();
    assert.match(window, /^\d+$/, '只应有一个独立的测试窗口');
    execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-a', '-l', window, join(dest, `term-${suffix}.png`)]);
  };
  /** 通过终端的括号粘贴协议传入图片路径，完全不碰系统剪贴板。 */
  const pasteImage = async () => {
    const path = at('MyProject/my-blog/logo.png');
    const png = readFileSync(join(ROOT, 'chromium/files/chrome/app/theme/chromium/product_logo_128.png'));
    writeFileSync(path, png);
    key(`\x1b[200~${path}\x1b[201~`);
    await wait(() => screen().replace(/\s/g, '').includes('[Image#1]'), '图片附件标记');
    await snap('image');
    await enter('检查这张测试图');
    // 首条请求可能只包含初始化提示；同时检查用户消息和实际图片字节。
    const containsImage = ({ message }) => message.messages.some(({ role, content }) => role === 'user' &&
      Array.isArray(content) && content.some(block => block.text?.includes('检查这张测试图')) &&
      content.some(({ type, source }) => type === 'image' && source?.media_type === 'image/png' &&
        source.type === 'base64' && Buffer.from(source.data, 'base64').equals(png)));
    await wait(() => proxy.requests.some(containsImage) && screen().includes('FAKE_REPLY'), '模拟接口收到原图并回复');
    log(`通过 图片路径粘贴，终端识别为附件，本机模拟接口收到相同的 ${png.length} 字节 PNG。未操作系统剪贴板`);
  };
  try {
    if (name === 'login') {
      delete user.env.ISLET_TEST_API;
      rmSync(at('.islet/claude/.claude.json'));
    }
    service = await daemon(user, env);
    assert.equal((await user.ask({ op: 'terminalCommand' })).command.state, 'ready');
    assert.equal(realpathSync(at('.local/bin/islet-claude')), realpathSync(LAUNCHER));
    if (name === 'offline') proxy.close();
    const test = name === 'login' ? '' : `ISLET_TEST_API=${user.env.ISLET_TEST_API}`;
    const broken = name === 'blocked' ? 'ISLET_TEST_BREAK=network' : '';
    writeFileSync(at('in'), '');
    writeFileSync(at('driver.py'), driver);
    writeFileSync(at('.zshrc'), 'export PATH="$HOME/.local/bin:$PATH"\nPROMPT="%~ %# "\nprecmd() { print -r -- $? >> "$HOME/codes" }\n');
    writeFileSync(at('runner'), `#!/bin/zsh -f\nexec /usr/bin/env -i HOME=${dir} ZDOTDIR=${dir} PATH=/usr/bin:/bin:/usr/sbin:/sbin SHELL=/bin/zsh SHELL_SESSIONS_DISABLE=1 TERM_PROGRAM="$TERM_PROGRAM" TERM="$TERM" USER=tester LANG=en_US.UTF-8 ISLET_TEST_CLAUDE='${user.env.ISLET_TEST_CLAUDE.replaceAll("'", "'\\''")}'  ${test} ${broken} /usr/bin/python3 -I ${at('driver.py')}\n`, { mode: 0o700 });
    if (ghostty) {
      instance = launchGhostty(dir);
      await once(instance, 'spawn');
      pid = String(instance.pid);
    } else {
      pid = execFileSync(helper, [dir], { encoding: 'utf8' }).trim();
    }
    assert.match(pid, /^[1-9]\d+$/);
    await wait(() => screen().includes('my-blog %') && read(at('sizes')).includes('38 126'), 'zsh 提示符及初始尺寸');
    await enter('islet-claude');
    if (name === 'run') {
      await wait(() => screen().includes('Claude Code') && screen().includes('❯'), 'Claude Code 会话');
      await snap(name);
      if (options.includes('--paste-image')) await pasteImage();
      // 命令行默认模式由真实 Claude 版本决定，第二次明确选择手动审批。
      await enter('/exit');
      await wait(() => read(at('codes')).trim().split('\n').length >= 2, '退出第一次会话');
      await enter('islet-claude --permission-mode default');
      await wait(() => screen().replace(/\s/g, '').toLowerCase().includes('manualmodeon'), '手动审批');
      await enter('中文审批 RUN:touch approved:END');
      await wait(() => screen().replace(/\s/g, '').includes('Doyouwanttoproceed?'), '确认框');
      await snap('approval'); await pause(850);
      assert.ok(!existsSync(at('MyProject/my-blog/approved')));
      const before = screen().split('FAKE_REPLY').length;
      key('1');
      await wait(() => existsSync(at('MyProject/my-blog/approved')) && screen().split('FAKE_REPLY').length > before, '审批完成');
      assert.ok(proxy.requests.some(request => request.text.includes('中文审批')));
      key('\0');
      await wait(() => read(at('sizes')).includes('26 90'), '缩放');
      await snap('resized');
      const running = at('MyProject/my-blog/running');
      const alive = () => {
        const child = read(running).trim();
        if (!/^[1-9]\d+$/.test(child)) return false;
        return spawnSync('/bin/kill', ['-0', child], { stdio: 'ignore' }).status === 0;
      };
      await enter('RUN:echo $$ > running; sleep 30:END');
      await wait(() => alive() || screen().replace(/\s/g, '').split('Doyouwanttoproceed?').length > 2, '长命令审批');
      if (!alive()) { await pause(1200); key('1'); }
      await wait(alive, '长命令启动');
      await pause(500); key('\x1b');
      await wait(() => !alive(), 'Esc 中断长命令');
      await pause(500); await enter('/exit');
      await wait(() => read(at('codes')).trim().split('\n').length >= 3, '返回命令行');
      assert.equal(read(at('codes')).trim().split('\n').at(-1), '0');
      log(`通过 ${name} ${terminalName}、中文审批、窗口尺寸（行 列）${read(at('sizes')).trim().replaceAll('\n', ' → ')}、Esc 中断、/exit`);
    } else if (name === 'login') {
      await wait(() => screen().includes('登录完成后，这里会自动继续。'), '登录提示');
      assert.equal(read(at('opened')).trim(), '-b app.islet.browser https://claude.invalid/login');
      await snap(name); key('\x03');
      await wait(() => read(at('codes')).trim().split('\n').length >= 2, '取消后返回命令行');
      log(`通过 ${name} ${terminalName} 中显示登录提示，指定 Islet（模拟打开），Ctrl+C 取消`);
    } else {
      await wait(() => read(at('codes')).trim().split('\n').length >= 2, '返回命令行');
      assert.equal(read(at('codes')).trim().split('\n').at(-1), '1');
      assert.ok(screen().includes(name === 'offline' ? `端口 ${proxy.port} 连不上，Claude 没有启动。` : '没有生效的项目：只能通过指定端口上网。请先更新 Islet，再重新运行。'));
      assert.ok(read(at('out')).includes('\x1b[31m'));
      await snap(name);
      log(`通过 ${name} ${terminalName} 显示红色错误提示，退出 1，回到 zsh`);
    }
  } finally {
    writeFileSync(at('stop'), '');
    if (instance?.pid) {
      // -e 下 Ghostty 随测试命令退出。只回收本次 spawn 的实例。
      if (instance.exitCode === null && !instance.signalCode) {
        const exit = once(instance, 'exit');
        const stop = setTimeout(() => instance.kill('SIGTERM'), 2000);
        const force = setTimeout(() => instance.kill('SIGKILL'), 5000);
        try { await exit; } finally { clearTimeout(stop); clearTimeout(force); }
      }
    } else if (pid) {
      for (let i = 0; i < 25 && !existsSync(at('stopped')); i++) await pause(40);
      const live = spawnSync('/bin/ps', ['-o', 'args=', '-p', pid], { encoding: 'utf8' }).stdout.trim();
      if (live.startsWith('/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal ') &&
        live.includes(`-Shell ${at('runner')} `)) spawnSync('/bin/kill', ['-TERM', pid]);
    }
    service?.kill(); proxy.close(); user.remove();
  }
}

try {
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, 'native.log'), `${terminalName}，临时 HOME，实际 Claude Code，模拟接口及登录\n`);
  writeFileSync(helper + '.swift', swift);
  execFileSync('/usr/bin/swiftc', [helper + '.swift', '-o', helper]);
  for (const name of ['offline', 'blocked', 'login', 'run']) await scenario(name);
} finally { rmSync(tools, { recursive: true }); }
