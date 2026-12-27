// 测试访达仅记录参数，临时项目不包含用户资料。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { daemon } from './fake.mjs';
import { sample } from './sample.mjs';

test('核对引用只返回现有项目文件的大小，访达定位和发送分别复查同一条路径', async () => {
  const {user, env, proxy} = await sample();
  const child=await daemon(user,env);
  try {
    const folder=user.at('MyProject/my-blog'), a='src/文章 标题.ts', b='archive/文章 标题.ts';
    const check=(paths,dir=folder)=>user.ask({op:'checkProjectFiles',folder:dir,paths});
    const reveal=path=>user.ask({op:'revealProjectFile',folder,path});
    for (const part of ['src','archive']) mkdirSync(join(folder,part));
    writeFileSync(join(folder,a),'你好');writeFileSync(join(folder,b),'test');
    writeFileSync(join(folder,'.env'),'mock');
    assert.deepEqual(await check([b,a,b,'none.ts','.env','../account.json']),{type:'fileStatus',files:[{path:b,size:4},{path:a,size:6}]});
    writeFileSync(join(folder,b),'longer file');
    renameSync(join(folder,'src'),join(folder,'moved'));symlinkSync(join(folder,'moved'),join(folder,'src'));
    assert.deepEqual(await check([a,b]),{type:'fileStatus',files:[{path:b,size:11}]});
    assert.equal((await check([b],'/')).reason,'folder');
    assert.equal((await check(Array(9).fill(b))).reason,'reference');
    for (const path of [a,'../account.json','/etc/hosts','.env','none.ts','archive']) assert.equal((await reveal(path)).reason,'reference');
    assert.equal(existsSync(user.at('opened')),false);
    assert.deepEqual(await reveal(b),{type:'done'});
    assert.equal(readFileSync(user.at('opened'),'utf8'),'-R '+join(realpathSync(folder),b)+'\n');
    assert.equal(proxy.requests.length,0);
    assert.deepEqual((await user.ask({op:'sessions'})).sessions,[]);
  } finally { child.kill();proxy.close();user.remove(); }
});
