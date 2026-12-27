// 临时资料、模拟钥匙串、本机 HTTP 服务。只用受控端口，绝不接管用户正在使用的代理。
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer as tcp } from 'node:net';
import { createServer as http } from 'node:http';
import { daemon, home } from '../fake.mjs';
import { launch, pause } from './chromium.mjs';
import { openWindow } from './window.mjs';

async function listen(server,...args) {
  server.listen(...args);
  await once(server,'listening');
  return server.address().port;
}
const requests=[];
function endpoint(label) {
  const server=http((request,response)=>{
    requests.push([label,request.url]);
    response.writeHead(200, {'content-type':'text/html','connection':'close','cache-control':'no-store'}).end(`<title>${label}</title>`);
  });
  server.on('connect',(_,socket)=>socket.end('HTTP/1.1 503 Unavailable\r\nConnection: close\r\n\r\n'));
  return server;
}
const blocked=endpoint('unconfirmed'),chosen=endpoint('chosen'),local=endpoint('local');
const badPort=await listen(blocked,0,'127.0.0.1'),port=await listen(chosen,0,'127.0.0.1'),localPort=await listen(local,0,'127.0.0.1');
const oldDefault=endpoint('default');
const captureDefault=await listen(oldDefault,7890,'127.0.0.1').then(()=>true,error=>{if(error.code==='EADDRINUSE')return false;throw error});
const config={proxy:{kind:'http',port},setupDone:true};
async function stop(service) {
  if(!service || service.exitCode!==null || service.signalCode!==null)return;
  const closed=once(service,'close');service.kill();await closed;
}
async function exercise(name,bad,shown=false) {
  const user=home(config),file=user.at('.islet/config.json');
  if(bad===null) rmSync(file);
  else if(bad==='unreadable') chmodSync(file,0);
  else writeFileSync(file,bad);
  mkdirSync(user.at('.islet/run'),{recursive:true});
  // 占住临时服务地址的无关同用户进程不能收到任何请求正文，包含最初的 watch。
  let received=0,connected=0;
  const unrelated=tcp(socket=>{
    connected++;
    socket.on('error',()=>{}).on('data',data=>{received+=data.length;socket.end()});
  });
  await listen(unrelated,user.at('.islet/run/isletd.sock'));
  let app,service;
  try {
    app=shown ? await openWindow({shared:{user,env:{}},page:'about:blank'}) : await launch({user,reuseService:true});
    const tab=await app.open();
    const nav=async url=>{const error=await tab.go(url);return error??tab.run(()=>document.title)};
    const ext=`http://proxy-state.invalid/${name}`;
    assert.equal(await nav(`http://localhost:${localPort}/${name}`),'local');
    assert.equal(await tab.go(ext),'net::ERR_PROXY_CONNECTION_FAILED','未确认代理时必须阻断外部连接');
    assert.equal(requests.filter(([label,url])=>label!=='local'&&url.includes(name)).length,0,'确认前有代理收到请求');
    const settings=await app.open('chrome://islet/settings/network');
    assert.equal(await settings.run(()=>!!document.querySelector('#root')),true,'无法打开内部修复页');
    for(let i=0;!connected&&i<50;i++)await pause(50);
    assert.ok(connected>0,'未接触到测试通道');
    assert.equal(received,0,'向未核验的服务发送了请求');
    await settings.close();
    if(bad==='unreadable')chmodSync(file,0o600);
    writeFileSync(file,JSON.stringify(config));
    await new Promise(resolve=>unrelated.close(resolve));
    service=await daemon(user);
    for(let i=0;i<80 && await nav(ext+'-fixed')!=='chosen';++i)await pause(100);
    assert.ok(requests.some(([label,url])=>label==='chosen'&&url.endsWith(name+'-fixed')),'修复后未恢复指定出口');
    if(shown){
      await app.until(()=>app.tree('当前环境').includes('端口已监听'),'原生端口监听');
      assert.equal((await user.ask({op:'testProxy'})).usable,false);
      await app.until(()=>app.tree('当前环境').includes('代理测试失败'),'原生代理测试结果');
    }
    await stop(service);
    if(shown)await app.until(()=>app.tree('当前环境').includes('后台失联'),'原生后台失联');
    assert.equal(await nav(ext+'-lost'),'chosen','后台断线改变代理');
    service=await daemon(user);
    if(shown)await app.until(()=>app.tree('当前环境').includes('后台已同步'),'重连后原生后台状态');
    assert.equal(await nav(ext+'-back'),'chosen','重连后改变指定出口');
    assert.ok(!requests.some(([label,url])=>['default','unconfirmed'].includes(label)&&url.includes(name)));
    console.log('通过',name,'拒绝未核验后台和未确认代理、保留本机服务和设置页、修复后重连与断线保留');
  } finally {
    try{await app?.close();}finally{await stop(service);unrelated.close();user.remove()}
  }
}
try {
  if(captureDefault){
    await exercise('broken-json','{');await exercise('unreadable','unreadable');
    await exercise('zero-port',JSON.stringify({proxy:{kind:'http',port:0}}));
    await exercise('missing',null);
  }else console.log('未验证 7890 已占用，跳过依赖独占默认端口的场景');
  await exercise('bad-kind',JSON.stringify({proxy:{kind:'unknown',port:badPort}}));
  await exercise('awaiting',JSON.stringify({setupDone:true,proxy:{kind:'http',port:badPort}}),process.argv.includes('--shown'));
}finally{for(const server of [oldDefault,blocked,chosen,local]){server.closeAllConnections();server.close()}}
