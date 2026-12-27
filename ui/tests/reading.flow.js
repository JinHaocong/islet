// 临时聊天记录模拟正常回复、表格、截断和特殊字符。
const {utimesSync,statSync}=await import('node:fs');
const table = '### 首页资源变化\n\n首页资源减少了 **46 KB**，正在检查其余分包。\n\n| 文件 | 升级前 | 升级后 | 变化 |\n| --- | ---: | ---: | ---: |\n| main.js | 184 KB | 148 KB | −36 KB |\n| styles.css | 34 KB | 24 KB | −10 KB |\n| **合计** | **218 KB** | **172 KB** | **−46 KB** |\n\n> 以上为压缩后的体积，其他页面仍在构建。';
function record(project, chat, content){
  const cwd=at('MyProject/'+project),file=at('.claude/projects/'+cwd.replace(/[^a-zA-Z0-9]/g,'-')+'/'+chat+'.jsonl'),time=statSync(file).mtime;
  appendFileSync(file,JSON.stringify({type:'assistant',sessionId:chat,message:{role:'assistant',content}})+'\n');utimesSync(file,time,time);
}
record('shop-web',CHATS.vite,table);
record('my-blog',CHATS.page,'参数 | 值\n:--- | ---:\n`a|b` | x\\|y\n测试 | <img src="file:///missing">\n\n> 按需执行\n\n- 第一项\n- 第二项\n\n```md\n| 示例 | 代码 |\n| --- | --- |\n| 值 | 1 |\n```');
record('my-blog',CHATS.dark,'文件 | 说明\n--- | ---\nREADME | 简短\n缺失 | '+ '长'.repeat(480));
const openTable=async()=>{
  await visit('newtab/claude');await see('最近的会话');await page.snapshot();
  await page.focus(`.islet-recent [data-chat="${CHATS.vite}"]`);await page.keyboard.press('Space');await see('首页资源变化');await page.snapshot();
};
const settle=()=>page.waitForFunction(()=>!document.querySelector('.islet-peek')?.getAnimations({subtree:true}).some(a=>a.playState==='running'));
const shot=async name=>{if('{{SHOTS}}'){await settle();await page.screenshot({path:'{{SHOTS}}/'+name+'.png'})}};
await runAll({
 '结构化排版保留原文与数值，快速切换不串回复':async()=>{
   await openTable();await shot('table');
   must(await page.evaluate(()=>document.querySelectorAll('.islet-answer-table tbody tr').length===3&&document.querySelector('blockquote').textContent.includes('压缩后')&&getComputedStyle(document.querySelector('td:last-child')).textAlign==='right'),'表格丢列或未对齐');
   await click('button','原文');await page.waitForSelector('.islet-peek-raw');must(await page.evaluate(()=>document.querySelector('.islet-peek-raw').textContent)===table,'原文被改变');await shot('raw');
   await click('button','排版'); await page.keyboard.press('ArrowUp');await see('按需执行');
   must(await page.evaluate(()=>document.querySelectorAll('table').length===1&&!document.querySelector('.islet-peek-answer img')&&document.querySelector('td').textContent==='a|b'&&document.querySelector('td:last-child').textContent==='x|y'&&document.querySelectorAll('.islet-answer-item').length===2&&document.querySelector('.islet-snippet code').textContent.startsWith('| 示例')),'转义竖线、代码或 HTML 边界错误');
   await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await see('README');
   must(await page.evaluate(()=>document.querySelectorAll('tbody tr').length===1 && document.querySelector('.islet-peek-answer').textContent.endsWith('…')),'截断表格被当作完整行');
   await page.keyboard.press('Escape');
 },
 '从正文拖到遮罩仍可继续读，从外部按下并松开才关闭':async()=>{
   await openTable();await settle();
   const [x,y]=await page.evaluate(()=>{const b=document.querySelector('.islet-answer-text p').getBoundingClientRect();return [b.x+8,b.y+8]});
   await page.mouse.move(x,y,{label:'定位速览正文'});await page.mouse.down({label:'开始拖选正文'});
   try{await page.mouse.move(1210,y,{label:'拖到窗口外侧'})}finally{await page.mouse.up({label:'松开保留速览'})}
   must(await page.evaluate(()=>!!document.querySelector('.islet-peek[open]')),'拖选误关闭');
   await page.mouse.click(1210,y,{label:'单击遮罩关闭'});await gone('关闭速览');
   must(await page.evaluate(()=>document.activeElement.dataset.chat)===CHATS.vite,'关闭后焦点未回原会话');
 },
 '窄窗深色与减少动态效果，表格内部滚动':async()=>{
   await page.cdp('Emulation.setDeviceMetricsOverride',{width:388,height:495,deviceScaleFactor:1,mobile:false});
   await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
   await openTable();await patch({theme:'dark',uiLanguage:'en'});await page.waitForSelector('html[lang=en]');await shot('table-dark');
   must(await page.evaluate(()=>{const d=document.querySelector('.islet-peek'),a=d.querySelector('article');return d.clientWidth===d.scrollWidth&&a.scrollWidth===a.clientWidth&&d.getBoundingClientRect().bottom<=innerHeight&&d.querySelector('table')&&d.querySelector('.islet-format').innerText.includes('Formatted')}),'表格溢出');
 },
});
