// 测试页的剪贴板、模型、账号都无需使用。
const begin = async () => { await visit('newtab/claude'); await see('最近的会话'); await page.snapshot(); };
const peek = async () => { await click('button','速览'); await see('用这句新建'); await page.snapshot(); };
const original = () => page.evaluate(() => [document.querySelector('textarea').value,document.querySelectorAll('.islet-preview').length,document.querySelector('select[aria-label="权限"]').value]);
await runAll({
  '从速览取回完整提问，原稿和图片留在原处，重复点回到已编辑的标签页': async () => {
    const cwd=at('MyProject/my-blog'), chat=CHATS.page, uuid=crypto.randomUUID();
    const prompt='分页组件的修改要求\n'+'检查边界。'.repeat(75)+'\n\t保留这一行';
    const path=at('.claude/projects/'+cwd.replace(/[^a-zA-Z0-9]/g,'-')+'/'+chat+'.jsonl');
    appendFileSync(path, JSON.stringify({uuid,cwd,sessionId:chat,type:'user',permissionMode:'acceptEdits',message:{role:'user',content:prompt+'\n@"./app.ts"\n@"/private/tmp/run/images-x/1.png"'}})+'\n');
    await begin(); await patch({permissionMode:'acceptEdits'}); await begin();
    await choose('权限','plan'); await choose('项目', at('MyProject/api-server'));
    await page.fill('textarea','原稿\n保留');
    await page.setInputFiles('input[type=file]', [ROOT+'/chromium/files/chrome/app/theme/chromium/product_logo_128.png']);
    await page.waitForSelector('.islet-preview'); await see('另开会话，保留当前输入'); await peek();
    must(!(await text()).includes('保留这一行'),'速览未截短');
    const draft=await clickOpen('用这句新建');
    try {
      await draft.waitForSelector('.islet-reuse small'); await draft.snapshot();
      const status = await draft.evaluate(()=>({text:document.querySelector('textarea').value,mode:document.querySelector('[aria-label="权限"]').value,
        folder:document.querySelector('[aria-label="项目"]').value,count:document.querySelectorAll('.islet-preview,.islet-ref-chip').length,
        url:location.href,active:document.activeElement.tagName}));
      must(status.text===prompt && status.folder===cwd && status.mode==='default' && !status.count && status.active==='TEXTAREA', '提问、权限、项目或焦点不对 '+JSON.stringify(status).slice(-300));
      must(status.url===BASE+'newtab/claude?reuse='+chat+'&turn='+uuid,'地址有额外内容');
      await draft.fill('textarea','新任务正在修改');
      await draft.click('.islet-modes button:first-child');
      await draft.waitForSelector('.islet-web-row'); await draft.snapshot();
      await draft.click('.islet-recent-actions button:first-child'); await draft.waitForSelector('.islet-peek-reuse'); await draft.snapshot();
      await draft.click('.islet-peek-reuse'); await draft.waitForSelector('.islet-reuse button');
      must(await draft.evaluate(()=>document.activeElement.tagName==='TEXTAREA' && document.activeElement.value==='新任务正在修改'),'在网页模式下未回到当前编辑页');
      await patch({uiLanguage:'en'}); await see('Quick Look'); await draft.waitForSelector('html[lang=en]');
      must(await draft.evaluate(()=>document.querySelector('textarea').value==='新任务正在修改' && !!document.querySelector('.islet-reuse')),'换语言重置了复用提问');
      await patch({uiLanguage:'zh'}); await see('最近的会话'); await draft.waitForSelector('html[lang=zh-CN]');
      await draft.snapshot(); await draft.click('.islet-reuse button');
      must(JSON.stringify(await original())===JSON.stringify(['原稿\n保留',1,'plan']),'原稿丢失');
      await peek(); await page.click('.islet-peek-reuse'); await gone('关闭速览');
      must((await task.tabs()).length===2,'另开了重复页');
      must(await draft.evaluate(()=>document.querySelector('textarea').value)==='新任务正在修改','已编辑的提问被覆盖');
    } finally { await draft.close(); }
  },
  '只放图片时键盘打开会话也保留原稿': async () => {
    await begin(); await page.setInputFiles('input[type=file]', [ROOT+'/chromium/files/chrome/app/theme/chromium/product_logo_128.png']);
    await page.waitForSelector('.islet-preview'); await page.focus('textarea'); await page.keyboard.press('ArrowDown');
    const [room] = await Promise.all([page.waitForEvent('popup',{timeout:6000}),page.keyboard.press('Enter')]);
    try { await room.waitForURL(BASE+'claude/'+CHATS.page); must((await original())[1]===1,'丢失图片'); } finally { await room.close(); }
  },
  '失效的原文不会被替换成最新提问，允许重试或从空白开始': async () => {
    await visit('newtab/claude?reuse='+CHATS.page+'&turn='+crypto.randomUUID()); await see('无法取回这条提问'); await page.snapshot();
    must(await page.evaluate(()=>document.querySelector('textarea').readOnly && document.querySelector('button[type=submit]').disabled),'取回失败仍能发送');
    await click('button','重试'); await see('无法取回这条提问'); await click('button','从空白开始'); await gone('无法取回这条提问');
    must(await page.evaluate(()=>!location.search && !document.querySelector('textarea').readOnly && !document.querySelector('textarea').value),'无法恢复空白页');
  },
});
