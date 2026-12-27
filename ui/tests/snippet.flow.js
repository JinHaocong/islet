// 写入临时对话，替换当前测试页的写入函数，检查复制文字且不接触系统剪贴板。
const { utimesSync, statSync } = await import('node:fs');
const primary = 'const offset = (page - 1) * pageSize;\nreturn posts.slice(offset, offset + pageSize);';
const longCode = 'def count():\n\tname = "<strong>不应当作 HTML 运行</strong>"  \n\n\treturn name';
const answers = [
  `页码从 1 开始，查询偏移量却从 0 开始。可以这样改。\n\n\`\`\`TypeScript\n${primary}\n\`\`\``,
  '这是较长的示例。\n```CSS\nbody {\n  --title: '+ 'var(--text, #fff) '.repeat(35)+';\n}\n```',
  `示例\n~~~python\r\n${longCode}\r\n~~~\n中间的说明\n\`\`\`\`md\n\`\`\`js\nlet y = 2\n\`\`\`\n\`\`\`\`\n结束`,
];
for (const [i, [project, chat]] of [['my-blog',CHATS.page],['shop-web',CHATS.vite],['my-blog',CHATS.dark]].entries()) {
  const cwd = at('MyProject/'+project);
  const file = at('.claude/projects/'+cwd.replace(/[^a-zA-Z0-9]/g,'-')+'/'+chat+'.jsonl');
  const time = statSync(file).mtime;
  appendFileSync(file,JSON.stringify({cwd,sessionId:chat,type:'assistant',message:{role:'assistant',content:[{type:'text',text:answers[i]}]}})+'\n');
  utimesSync(file,time,time);
}
const peekCode = async () => {
  await visit('newtab/claude'); await see('速览'); await page.snapshot();
  await page.evaluate(()=>{
    window.writes = [];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async body=>{window.writes.push(body);if(window.rejectWrite)throw Error('denied');}}});
  });
  await page.focus(`.islet-recent button[data-chat="${CHATS.page}"]`);
  await page.keyboard.press('Space'); await see('TypeScript'); await page.snapshot();
};
const captureCode = async name => {
  if (!'{{SHOTS}}') return;
  await page.evaluate(()=>Promise.allSettled(document.querySelector('.islet-peek').getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished)).then(()=>true));
  await page.screenshot({path:'{{SHOTS}}/'+name+'.png'});
};
const down = async () => { await page.keyboard.press('ArrowDown'); await see('仅显示节选'); await page.snapshot(); };
await runAll({
  '完整围栏复制正文，反馈复原，切到节选仅能打开原会话': async () => {
    await peekCode(); await captureCode('snippet');
    const copy='.islet-copy-code'; await page.focus(copy); await page.keyboard.press('Space'); await see('已复制');
    must(await page.evaluate(()=>window.writes.join(''))===primary,'复制带入语言、围栏或额外换行');
    await captureCode('copied'); await gone('已复制'); await down(); await captureCode('excerpt');
    must(await page.evaluate(()=>!document.querySelector('.islet-copy-code')&&document.querySelector('.islet-snippet code').textContent.endsWith('…')),'节选允许复制');
    must(await page.evaluate(()=>!!document.querySelector('.islet-code-open')),'没有提供原会话入口');
  },
  '多段代码独立复制，保留制表符和空白，四引号中的三引号仍是代码': async () => {
    await peekCode(); await down(); await page.keyboard.press('ArrowDown'); await see('中间的说明'); await page.snapshot();
    must(await page.evaluate(()=>document.querySelectorAll('.islet-copy-code').length===2&&!document.querySelector('.islet-snippet strong')),'段落或纯文本失效');
    await page.click('.islet-copy-code >> nth=0'); await see('已复制');
    must(await page.evaluate(()=>window.writes[0])===longCode,'缩进丢失');
    await page.click('.islet-copy-code >> nth=1'); await until(()=>page.evaluate(()=>window.writes.length===2),'第二段');
    must(await page.evaluate(()=>window.writes[1])==='```js\nlet y = 2\n```','内层围栏错误');
    await page.keyboard.press('ArrowUp'); await see('仅显示节选'); await page.keyboard.press('ArrowUp'); await see('TypeScript'); await gone('已复制');
    await page.keyboard.press('Escape'); await gone('关闭速览');
  },
  '窄窗深色减动，复制失败选中相同代码，允许重试': async () => {
    await page.cdp('Emulation.setDeviceMetricsOverride',{width:425,height:470,mobile:false,deviceScaleFactor:1});
    await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await peekCode(); await patch({theme:'dark'}); await page.waitForSelector('html[data-theme=dark]');
    await page.evaluate(()=>{window.rejectWrite=true});await page.click('.islet-copy-code');await see('无法自动复制');
    must(await page.evaluate(()=>getSelection().toString())===primary,'失败后选区不对');
    must(await page.evaluate(()=>{const d=document.querySelector('dialog[open]'),pre=d.querySelector('pre');return d.clientWidth===d.scrollWidth&&d.clientHeight===d.scrollHeight&&pre.scrollWidth>pre.clientWidth&&d.getBoundingClientRect().bottom<=innerHeight}),'窄窗横向滚动或弹窗越界');
    await page.waitForSelector('pre[data-right]');
    await page.evaluate(()=>{const el=document.querySelector('.islet-snippet pre');el.scrollLeft=el.scrollWidth;});
    await page.waitForSelector('pre[data-left]:not([data-right])');
    await page.evaluate(()=>{document.querySelector('.islet-snippet pre').scrollLeft=0;});
    await captureCode('copy-manual'); await page.evaluate(()=>{window.rejectWrite=false}); await page.click('.islet-copy-code');await see('已复制');await gone('无法自动复制');
    await patch({uiLanguage:'en'}); await see('Quick Look'); await page.waitForSelector('html[lang=en]'); await captureCode('code-english');
    await page.keyboard.press('ArrowDown'); await see('Excerpt only'); await page.snapshot();
    await page.click('.islet-code-open'); await until(async()=>await place()==='claude/'+CHATS.vite,'打开节选所属会话');
  },
});
