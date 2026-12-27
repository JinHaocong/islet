// 模拟终端：在里面运行真实的 Claude Code，输入文字、读取画面。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

// Node 没有自带的模拟终端，用系统 Python 建一个，再转成普通的输入输出。
const BRIDGE = `
import os,pty,select,sys,fcntl,termios,struct
pid,fd=pty.fork()
if pid==0: os.execv(sys.argv[1],sys.argv[1:])
fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',40,120,0,0))
sys.stderr.write(str(pid)+'\\n');sys.stderr.flush()
while True:
    r,_,_=select.select([fd,0],[],[])
    if fd in r:
        try: d=os.read(fd,65536)
        except OSError: break
        if not d: break
        os.write(1,d)
    if 0 in r:
        d=os.read(0,65536)
        if d: os.write(fd,d)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid,0)[1]) if hasattr(os,'waitstatus_to_exitcode') else 0)
`;
/** 去掉控制符，只留文字。 */
export const plain = text => text.replace(/\x1b\[\d*C/g, ' ').replace(/\x1b(\[[0-9;?<>=]*[a-zA-Z~]|\][^\x07\x1b]*(\x07|\x1b\\)|[=>()][0-9A-Z]?)/g, '');

export const pause = time => new Promise(done => setTimeout(done, time));

/** 在模拟终端里运行一条命令。 */
export function terminal(command, options) {
  const child = spawn('/usr/bin/python3', ['-I', '-c', BRIDGE, ...command], options);
  let screen = '', pid = '';
  child.stdout.on('data', part => screen += part); child.stderr.on('data', part => pid += part);
  const closed = new Promise(done => child.on('close', done));
  const text = () => plain(screen);
  // 界面用移动光标代替空格，所以去掉空白再比较。
  const tight = () => text().replace(/\s+/g, '');
  const until = async (check, name) => {
    const began = Date.now();
    while (!check()) { if (Date.now() - began > 15_000) assert.fail(`等不到：${name}\n${text().slice(-1500)}`); await pause(50); }
  };
  const press = keys => child.stdin.write(keys);
  const type = async line => { press(line); await pause(300); press('\r'); };
  /** 首次进入会依次出现几个确认框（顺序由 Claude 决定），每个只处理一次，确认选中后才按回车。prompt 是输入框出现的标志。 */
  const enter = async (prompt = /bypasspermissionson/i) => {
    const dialogs = new Map([['Trustthisfolder?', 'Yes,Itrustthisfolder'], ['DoyouwanttousethisAPIkey?', 'Yes'], ['BypassPermissionsmode', 'Yes,Iaccept']]);
    const ready = () => prompt.test(tight());
    while (dialogs.size) {
      let title;
      await until(() => ready() || (title = [...dialogs.keys()].find(key => tight().includes(key))), '确认框或输入框');
      if (!title) break;
      const selected = () => tight().lastIndexOf(`❯${dialogs.get(title)}`) > tight().lastIndexOf('❯No');
      await until(() => tight().includes('entertoconfirm'), `${title} 画完`);
      // Claude 会忽略确认框刚出现时的按键（直接运行也一样），所以等它稳定。
      await pause(1000);
      if (!selected()) press(title.startsWith('Doyou') ? '\x1b[A' : '\x1b[B');
      await until(selected, `选中 ${dialogs.get(title)}`);
      dialogs.delete(title); screen = '';
      press('\r');
    }
    await until(ready, '输入框');
  };
  /** 桥接程序和里面的程序是两组进程，都要结束，否则删掉临时目录后 Claude 还会往里写。 */
  const kill = () => {
    child.kill('SIGKILL');
    try { process.kill(-Number(pid), 'SIGKILL'); } catch { /* 已经退出 */ }
  };
  return { closed, enter, kill, raw: () => screen, pid: () => Number(pid), press, text, type, until };
}
