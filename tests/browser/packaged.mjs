// 仅在独立签名候选包中验证真实 release 角色。应用与后台共用临时资料，禁止启动日常服务。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { connect } from 'node:net';
import { home, upstream, TEST_VERSION } from '../fake.mjs';
import { APP, launch, pause } from './chromium.mjs';

assert.ok(process.env.ISLET_CHROMIUM && APP.endsWith('/Islet.app/Contents/MacOS/Islet'), '请指定候选包中的 ISLET_CHROMIUM');
const helpers = join(dirname(dirname(APP)), 'Helpers');
const proxy = await upstream(), user = home({ terminalCommand: false, proxy: {kind:'http',port:proxy.port} });
const env = { HOME:user.dir, ISLET_HOME:user.at('.islet'), PATH:'/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR:'/private/tmp', USER:'tester', SHELL:'/bin/zsh' };
const service = spawn(join(helpers,'isletd'), [], {cwd:user.dir,env,stdio:'ignore'});
const ended = once(service,'exit');
let browser;
try {
  for(let i=0;i<160 && !existsSync(user.at('.islet/run/sessions.json'));i++) await pause(30);
  assert.ok(existsSync(user.at('.islet/run/isletd.sock')) && service.exitCode===null);
  // 普通同用户的 Node 进程不能建立控制通道。测试只连接，不发送指令。
  await new Promise((resolve,reject)=>{
    const socket = connect(user.at('.islet/run/isletd.sock'));
    socket.setTimeout(3000,()=>{socket.destroy();reject(Error('未拒绝无关调用方'))});
    socket.once('close',resolve).on('error',err=>{ if(err.code!=='ECONNRESET') reject(err); });
  });
  console.log('通过 正式后台主动关闭无关进程的连接');
  browser = await launch({ user, reuseService:true, env });
  const page = await browser.open('chrome://islet/settings/isolation',true);
  async function waitFor(label, attempts = 120) {
    for (let i=0;i<attempts;i++) {
      if(await page.run(text=>document.body.innerText.includes(text),label)) return;
      await pause(100);
    }
    const state = await page.run(() => {
      const text = document.body.innerText;
      return ['检查未通过', '检查未完成', '正在检查', '后台已断开', '后台服务没有启动'].find(s => text.includes(s))
        ?? (text ? '页面已渲染' : '页面无内容');
    });
    throw Error(`未等到 ${label}，${state}`);
  }
  // 后台的隔离子进程本身允许 20 秒，另留出首次启动和页面同步时间。
  await waitFor('检查通过', 250);
  console.log('通过 同包 WebUI、服务、启动器、命令助手完成受限自检');
  // 实测发布版的同包通道也允许授权页面更换别名。只用该次临时资料。
  const readAlias = () => JSON.parse(readFileSync(user.at('.islet/config.json'), 'utf8')).hostAlias;
  const previous = readAlias();
  assert.match(previous, /^[A-Z][a-z]{2,15}$/);
  await waitFor(previous);
  const press = async label => {
    await waitFor(label);
    assert.ok(await page.run(text => {
      const button = [...document.querySelectorAll('button')].find(b => b.innerText.trim() === text);
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, label));
  };
  await press('重新生成');
  await press('确认更换');
  for (let i=0; i<80 && readAlias()===previous; i++) await pause(50);
  assert.match(readAlias(), /^[A-Z][a-z]{2,15}$/);
  assert.notEqual(readAlias(), previous);
  await waitFor(readAlias());
  await waitFor('检查通过', 250);
  console.log('通过 临时安装主机别名显示、确认更换和隔离复检');
  await page.go('chrome://islet/newtab/claude');
  await waitFor('安装 Claude Code');
  const versions=user.at('.islet/versions'); mkdirSync(versions,{recursive:true});
  symlinkSync(TEST_VERSION,join(versions,'current'));
  await page.go('chrome://islet/settings/update');
  await waitFor('重新安装');
  console.log('通过 缺少程序时引导安装，版本链接损坏时可重装');
  mkdirSync(join(versions,TEST_VERSION));
  execFileSync('/bin/cp',['-cL',user.env.ISLET_TEST_CLAUDE,join(versions,TEST_VERSION,'claude')]);
  const version = execFileSync(join(helpers,'islet-claude'),['--version'],{env,cwd:user.dir,encoding:'utf8',timeout:15000});
  assert.equal(version.trim(),`${TEST_VERSION} (Claude Code)`);
  assert.equal(proxy.requests.length,0);
  console.log('通过 独立官方 CLI 在正式包中完成签名、自检与本地版本查询，无模型对话');
} finally {
  try { await browser?.close(); } finally {
    service.kill(); await ended; proxy.close(); user.remove();
  }
}
