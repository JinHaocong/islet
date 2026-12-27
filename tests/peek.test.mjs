// 临时项目内的本地速览。绝不打开终端，不向代理请求摘要。
import assert from 'node:assert/strict';
import { appendFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { daemon } from './fake.mjs';
import { sample } from './sample.mjs';

test('速览只按指定编号返回用户与助手原文，排除其他会话、工具结果及图片', async () => {
  const { user, proxy, chats } = await sample();
  const child = await daemon(user);
  try {
    const peek = chat => user.ask({ op: 'peekChat', chat });
    const initial = await peek(chats.page);
    assert.equal(initial.type, 'chatPreview');
    assert.equal(initial.chat, chats.page);
    assert.match(initial.question, /文章列表/);
    assert.match(initial.answer, /0 开始计算/);
    const dir = user.at('.claude/projects', user.at('MyProject/my-blog').replace(/[^a-zA-Z0-9]/g, '-'));
    const log = `${dir}/${chats.page}.jsonl`;
    const record = (role, content, extra) => JSON.stringify({type: role, sessionId: chats.page, message: {role,content}, ...extra})+'\n';
    appendFileSync(log, record('user', '一个新问题'));
    assert.equal((await peek(chats.page)).answer, '');
    appendFileSync(log, record('assistant', [{type:'tool_use',name:'Read',input:{file_path:'/demo/notes.md'}}],{cwd:'/demo'})+
      record('user', [{type:'tool_result',content:'模拟结果'}])+record('assistant',[{type:'thinking',thinking:'忽略'},{type:'text',text:'新的回复'}])+
      record('assistant','其他会话',{sessionId:chats.dark})+record('user','其他任务',{isSidechain:true})+'{"unfinished"');
    assert.deepEqual(await peek(chats.page), {type:'chatPreview',chat:chats.page,question:'一个新问题',answer:'新的回复',file:'notes.md'});
    const outside = user.at('outside.jsonl'), linked = randomUUID();
    writeFileSync(outside, record('user', '模拟外部内容'));
    symlinkSync(outside, `${dir}/${linked}.jsonl`);
    for (const id of [linked, '../outside', randomUUID()]) assert.equal((await peek(id)).type,'failed');
    assert.deepEqual((await user.ask({op:'sessions'})).sessions, []);
    assert.equal(proxy.requests.length, 0);
  } finally { child.kill(); proxy.close(); user.remove(); }
});

test('复用锁定速览的那次提问，保留完整排版，不带回复、权限、图片或文件引用', async () => {
  const { user, proxy, chats } = await sample();
  const child = await daemon(user);
  try {
    const cwd = user.at('MyProject/my-blog'), chat = chats.page;
    const log = user.at('.claude/projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${chat}.jsonl`);
    const write = (content, extra = {}) => {
      const uuid = randomUUID();
      appendFileSync(log, JSON.stringify({ type: 'user', message: { role: 'user', content }, cwd, uuid,
        permissionMode: 'bypassPermissions', sessionId: chat, ...extra }) + '\n');
      return uuid;
    };
    const peek = () => user.ask({ op: 'peekChat', chat });
    const reuse = (turn, id = chat) => user.ask({ op: 'reusePrompt', chat: id, turn });
    const prompt = '  分析这段排版\n' + '长问题'.repeat(120) + '\n\n\t这一行要完整保留。';
    const turn = write([{type:'text',text:prompt + '\n@"./test/文章 记录.md"\n@"/tmp/run/images-id/1.png"'}, {type:'image',data:'x'}]);
    const short = await peek();
    assert.equal(short.turn,turn);
    assert.equal(short.question, prompt.trim().replace('\t','').slice(0,240)+'…');
    write('新的问题');
    const ignored = [write('子任务',{isSidechain:true}), write('注入',{isMeta:true}), write('其他记录',{sessionId:chats.test}),
      write([{type:'tool_result',content:'工具输出'}]), write('@"./only.md"'), '../test', randomUUID()];
    assert.equal((await peek()).turn,undefined);
    assert.deepEqual(await reuse(turn), {type:'promptDraft',prompt,folder:cwd});
    for (const id of ignored) assert.equal((await reuse(id)).type,'failed');
    assert.equal((await reuse(turn, chats.test)).type,'failed');
    assert.deepEqual((await user.ask({op:'sessions'})).sessions, []);
    assert.equal(proxy.requests.length, 0);
  } finally { child.kill(); proxy.close(); user.remove(); }
});

test('速览回答保留代码缩进与空行，统一换行符，超出 440 字时明确截断', async () => {
  const { user, proxy, chats } = await sample();
  const child = await daemon(user);
  try {
    const cwd = user.at('MyProject/my-blog'), chat = chats.page;
    const log = user.at('.claude/projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${chat}.jsonl`);
    const read = async text => {
      const content = [{ type: 'thinking', thinking: '不展示' }, { type: 'text', text }];
      appendFileSync(log, JSON.stringify({ type: 'assistant', sessionId: chat, message: { role: 'assistant', content } })+'\n');
      return (await user.ask({op:'peekChat',chat})).answer;
    };
    const code = '示例\n```python\ndef main():\n\tvalue = "甲"  \n\n\treturn value\n```';
    assert.equal(await read(code.replaceAll('\n','\r\n')),code);
    const long = '```ts\n' + '例'.repeat(448) + '\n```';
    assert.equal(await read(long),long.slice(0,440)+'…');
    assert.equal(proxy.requests.length,0);
  } finally { child.kill(); proxy.close(); user.remove(); }
});
