// 真实 CLI 与本机模拟接口。所有文件和会话都属于本次临时用户。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import test from 'node:test';
import { daemon, LAUNCHER, upstream } from './fake.mjs';
import { sample } from './sample.mjs';
import { pause, terminal } from './terminal.mjs';

// 在最后一次代理握手时关闭请求通道，模拟用户在接回完成前关闭页面。
async function cancelDuringCheck(user, change, chat, session) {
  const proxy = createServer();
  let seen = 0;
  proxy.on('connect', (request, socket) => {
    // 外部终端仍在运行，可能有与预检无关的后台连接，不能把它当成正在等待取消的握手。
    socket.on('error', () => {});
    if (request.url !== 'api.anthropic.com:443') return socket.end('HTTP/1.1 503 Unavailable\r\n\r\n');
    if (++seen === 1) socket.end('HTTP/1.1 200 OK\r\n\r\n');
    else proxy.emit('waiting', socket);
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const client = connect(user.at('.islet/run/isletd.sock'));
  let pending;
  try {
    await change(proxy.address().port);
    const message = Buffer.from(JSON.stringify({ op: 'take', chat, session }));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(message.length);
    client.write(Buffer.concat([length, message]));
    [pending] = await once(proxy, 'waiting', { signal: AbortSignal.timeout(8000) });
    pending.resume();
    const cancelled = once(pending, 'end', { signal: AbortSignal.timeout(2000) });
    client.destroy();
    await cancelled;
  } finally {
    client.destroy();
    pending?.destroy();
    proxy.closeAllConnections();
    proxy.close();
  }
}

function scene(name, run) {
  test(name, {timeout: 60000}, async () => {
    const sampleData = await sample({config:{permissionMode:'bypassPermissions'}});
    const { user, proxy, env } = sampleData;
    const service = await daemon(user, env);
    const sessions = async () => (await user.ask({op:'sessions'})).sessions;
    const stop = async chat => user.ask({op:'endChat',chat});
    const watch = user.watch();
    const project = user.at('MyProject/my-blog');
    const history = chat => user.at('.claude/projects', project.replace(/[^a-zA-Z0-9]/g,'-'),chat+'.jsonl');
    try { await run({...sampleData,sessions,watch,stop,project,history}); }
    finally {
      watch.close();
      for(const item of await sessions().catch(()=>[])) if(item.place.kind==='islet') await stop(item.chat);
      service.kill();proxy.close();user.remove();
    }
  });
}

scene('接回前检查指定的原端、代理、目录与历史，失败保持原连接，重复请求只接回一次', async ({user,proxy,chats,sessions,watch,project,history})=>{
  const deny = await upstream();
  const chat = chats.page;
  const outside = terminal([LAUNCHER,'--resume',chat,'--permission-mode','default'],{cwd:project,env:user.env});
  const change = port => user.ask({op:'changeConfig',patch:{proxy:{port}}});
  try {
    await outside.until(()=>outside.text().includes('文章列表'),'外部已恢复原文');
    const [original] = await sessions();
    const take = (session=original.session) => user.ask({op:'take',chat,session});
    const reject = async (reason,session) => {
      assert.deepEqual(await take(session),{type:'failed',reason});
      assert.deepEqual(await sessions(),[original]);
    };
    await reject('still-in-use','stale-session');
    await change(9);await reject('offline');
    await change(deny.port);await reject('offline');
    assert.ok(deny.tunnels.length>0,'监听中的拒绝代理必须被识别');
    await cancelDuringCheck(user, change, chat, original.session);
    assert.deepEqual(await sessions(), [original], '页面已关闭时不能结束外部会话');
    await change(proxy.port);
    const moved = async (path,reason) => {
      renameSync(path,path+'.away');
      try { await reject(reason); } finally { renameSync(path+'.away',path); }
    };
    await moved(project,'folder');
    await moved(history(chat),'chat');
    await outside.type('MARK_KEEP_ORIGINAL');
    await outside.until(()=>outside.text().includes('FAKE_REPLY'),'被拒绝后原端仍可收发');
    await pause(400);
    const replies = await Promise.all([take(), take()]);
    assert.deepEqual(replies.map(r=>r.reason??r.type).sort(),['done','still-in-use']);
    const [next] = await sessions();
    assert.equal(next.place.kind,'islet');assert.notEqual(next.session,original.session);
    assert.equal(next.chat,chat);assert.equal((await sessions()).length,1);
    assert.deepEqual(await take(),{type:'failed',reason:'still-in-use'});
    const view = user.attach(chat);
    try { await view.until('MARK_KEEP_ORIGINAL'); } finally { view.close(); }
    await watch.until(s=>s.sessions.some(item=>item.session===next.session && item.mode==='default'),'接回后沿用明确的原权限');
  } finally { outside.kill();deny.close(); }
});

scene('无权限或未知权限的历史只恢复为每次询问，旧会话环境不随新配置变化', async ({user,chats,watch,sessions,history})=>{
  const targets=[chats.page,chats.dark];
  for(const [i,chat] of targets.entries()) {
    const file=history(chat);
    const original=readFileSync(file,'utf8');
    const content=original.replace('"permissionMode":"'+(i?'acceptEdits':'default')+'",',i?'"permissionMode":"futureMode",':'');
    assert.notEqual(content, original, '样例确实已替换为未知权限或去掉权限字段');
    writeFileSync(file,content);
    assert.deepEqual(await user.ask({op:'openChat',chat}),{type:'done'});
    await watch.until(s=>s.sessions.some(item=>item.chat===chat && item.mode==='default'),'安全默认权限');
  }
  const before=await sessions();
  const previous=(await user.ask({op:'readConfig'})).config.hostAlias;
  assert.ok(before.length>0 && before.every(item=>item.environment.hostAlias===previous));
  const rotation=await user.ask({op:'regenerateHostAlias',previous});
  assert.equal(rotation.type,'config');
  assert.notEqual(rotation.config.hostAlias,previous);
  assert.deepEqual(await sessions(),before,'更换别名不改变运行中的会话');
  assert.ok(before.every(item=>item.environment.timezone==='America/Los_Angeles' && item.environment.language==='en-US' && item.environment.hide.gpu));
  await user.ask({op:'changeConfig',patch:{timezone:'Asia/Tokyo', language:'ja-JP', hide:{gpu:false}}});
  assert.deepEqual(await sessions(),before);
  assert.deepEqual(await user.ask({op:'openChat',chat:chats.vite}),{type:'done'});
  const latest=await watch.until(s=>s.sessions.some(item=>item.chat===chats.vite),'变更后的新会话');
  const { environment }=latest.sessions.find(item=>item.chat===chats.vite);
  assert.equal(environment.hostAlias,rotation.config.hostAlias,'后续会话采用新别名');
  assert.deepEqual([environment.timezone,environment.language,environment.hide.gpu],['Asia/Tokyo','ja-JP',false]);
});

scene('已运行的两个 Islet 终端之间切换冲突，接入和结束操作始终指向原终端',async ({user,chats,sessions})=>{
  const source = chats.dark, target = chats.page;
  const open = async (chat,text) => {
    assert.equal((await user.ask({op:'openChat',chat})).type,'done');
    const screen=user.attach(chat);await screen.until(text);return screen;
  };
  const first=await open(source,'给首页加暗色模式');
  const owner=await open(target,'文章列表');
  try {
    // 让正式 CLI 自己发出 SessionStart。旧实现先改终端表，再等待一秒检查占用。
    first.type('/resume '+target);await pause(300);first.type('\r');
    await pause(350);
    const attached=user.attach(target);
    try { await attached.until('文章列表');assert.ok(!attached.text().includes('给首页加暗色模式')); }
    finally { attached.close(); }
    await first.until(()=>first.ended!==undefined);
    assert.ok((await sessions()).some(item=>item.chat===target));
    owner.type('MARK_STILL_ACTIVE');await pause(300);owner.type('\r');await owner.until('FAKE_REPLY');
    await user.ask({op:'endChat',chat:target});await owner.until(()=>owner.ended!==undefined);
  } finally { first.close();owner.close(); }
});
