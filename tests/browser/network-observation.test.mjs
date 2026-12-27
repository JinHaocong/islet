// 不启动浏览器。用固定样本核对进程树、系统采样错误、候选地址与慢读队列。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { browserTree, inspectSockets, checkCandidates, gpuResult } from './network-observation.mjs';

const fixture = ` 905 900 helper --type=renderer\n 901 100 Islet\n 900 901 child --type=utility --utility-sub-type=network\n 988 100 unrelated`;
test('系统采样包括后代，排除同级无关程序',()=>{
  assert.deepEqual(browserTree(fixture,901).map(p=>p.pid).sort(), [900,901,905]);
  assert.deepEqual(browserTree(fixture,123),[]);
});
test('已知回环、空结果、非本机、工具失败分别判断',()=>{
  const loop='p900\nf9\nPTCP\nn127.0.0.1:49999->127.0.0.1:3210\n';
  const test=(text,code=0,stderr='')=>inspectSockets(text,code,stderr);
  assert.deepEqual(test(loop),[{pid:900,protocol:'TCP',remote:'127.0.0.1:3210'}]);
  assert.deepEqual(test('',1),[]);
  assert.throws(()=>test('',1,'not permitted'));
  assert.throws(()=>test('',2));assert.throws(()=>test('bad output'));
  assert.equal(test('p905\nf8\nPUDP\nn[::1]:4011->[2001:db8::1]:3478\n')[0].remote,'[2001:db8::1]:3478');
});
test('候选地址和不可验证状态不能当作隐藏通过',()=>{
  const local = new Set(['192.168.1.15','fe80::1']);
  assert.equal(checkCandidates([],local),true);
  assert.equal(checkCandidates([{address:'abc.local',relatedAddress:null}],local),true);
  assert.equal(checkCandidates([{address:'abc.local',relatedAddress:'fe80::1'}],local),false);
  assert.equal(checkCandidates([{address:'192.168.1.15'}],local),false);
  assert.equal(checkCandidates('超时',local),null);
  assert.equal(gpuResult(null),null);assert.equal(gpuResult({}),null);
  assert.equal(gpuResult({architecture:'',device:'',description:''}),true);
  assert.equal(gpuResult({architecture:'abc',device:'',description:''}),false);
});
const ts=createRequire(new URL('../../ui/package.json',import.meta.url))('typescript');
async function queue(){
  const text=readFileSync(new URL('../../ui/src/browser/pipeWriter.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
  return (await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))).pipeWriter;
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('多页慢读时每条通道只有一个待确认分片，取消、拒绝和超量会停止',async()=>{
  const writer=await queue();
  const pages=Array.from({length:5},()=>{
    const seen=[],ready=[];let closed=0;
    const pipe=writer(bytes=>new Promise(resolve=>{seen.push(bytes);ready.push(resolve)}),()=>++closed);
    return {pipe,seen,ready,failures:()=>closed};
  });
  for(const {pipe,seen} of pages){pipe.send(new Uint8Array(1024*1024).fill(11));pipe.send(new Uint8Array([42]));assert.equal(seen.length,1);assert.equal(seen[0].length,128*1024);}
  const [a,b,c,d,e]=pages;
  for(let i=0;i<8;i++){a.ready[i]({accepted:true});await turn();}assert.deepEqual(a.seen.at(-1),[42]);
  b.pipe.stop();b.ready[0]({accepted:true});await turn();assert.equal(b.seen.length,1);
  c.ready[0]({accepted:false});await turn();assert.equal(c.failures(),1);assert.equal(c.seen.length,1);
  d.pipe.send(new Uint8Array(16*1024*1024));assert.equal(d.failures(),1);
  for(let i=0;i<5000;i++) e.pipe.send(new Uint8Array([1]));assert.equal(e.failures(),1);
});
