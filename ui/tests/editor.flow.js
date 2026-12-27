// 仅在样例项目内编辑草稿，记下测试页发起的操作名，确认展开时不会发起会话。
const field = '.islet-compose textarea', expanded = '.islet-expanded-editor[open]';
const words = `请帮我调整文章列表页的排版，先看附件里的深色截图。

保留现在的字体、配色和每页文章数量，重点检查三个地方。

1. 第一篇文章的标题和封面左边缘要对齐。
2. 窄窗下，分类标签换行时不要挤掉日期。
3. 点击下一页后，把焦点移到新一页的第一篇标题。

请在浅色、深色下各检查一次，再用 390 像素的窄窗复核。
最后列出改动涉及的文件，附上前后对比截图。`;
const size = (width,height) => page.cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
const settle = () => page.waitForFunction(() => !document.querySelector('.islet-compose').getAnimations({subtree:true}).some(a=>a.playState==='running'));
const start = async (text=words) => {
  await visit('newtab/claude'); await see('最近的会话'); must((await page.snapshot()).includes('要做的事'),'编辑框对辅助功能不可见');
  await page.evaluate(() => {
    window.field = document.querySelector('textarea'); window.ops = [];
    const api=window.isletBrowser, open=api.openPipe;
    api.openPipe=events=>{const pipe=open(events);return {...pipe,send:bytes=>{
      const req=JSON.parse(new TextDecoder().decode(bytes.subarray(4)));window.ops.push(req.op);pipe.send(bytes);
    }}};
  });
  await page.fill(field,text);
};
const open = async () => {
  await page.waitForSelector('.islet-expand');await page.snapshot();await page.click('.islet-expand');
  await page.waitForSelector(expanded);await settle();await page.snapshot();
};
const closed = async () => {
  await page.waitForFunction(()=>!document.querySelector('.islet-expanded-editor[open]'));await settle();
  must(await page.evaluate(()=>document.activeElement===window.field&&document.querySelector('textarea')===window.field&&!window.ops.includes('startChat')), '丢失焦点、重建编辑框或误发送');
};
const cursor = () => page.evaluate(()=>[window.field.selectionStart,window.field.selectionEnd,window.field.selectionDirection].join('/'));
const draft = () => page.evaluate(()=>window.field.value);
const shot = async name => {if ('{{SHOTS}}') await page.screenshot({path:'{{SHOTS}}/'+name+'.png'});};
await runAll({
  '五行展开，保留长提问、选区、文件、图片和权限': async()=>{
    await size(1270,740);await start('一\n二\n三\n四');await settle();
    must(!await page.evaluate(()=>document.querySelector('.islet-expand')!=null),'四行出现展开');
    await page.fill(field,'一\n二\n三\n四\n五');await page.waitForSelector('.islet-expand');
    for(const name of ['Posts.tsx','list.css'])writeFileSync(at('MyProject/my-blog/'+name),'demo');
    await click('button','引用项目文件'); await see('Posts.tsx'); await page.snapshot();
    for(const name of ['Posts.tsx','list.css'])await page.click(`.islet-ref-results [aria-label="${name}"]`);
    await page.click('.islet-ref-insert');await page.waitForSelector('.islet-ref-tray');
    await page.setInputFiles('input[type=file]',ROOT+'/design/v8/frames/dark-newtab.png');await page.waitForSelector('.islet-preview');
    await page.fill(field,words);await page.evaluate(()=>{window.field.setSelectionRange(1,7,'backward');window.field.scrollTop=0});await settle();await shot('editor');
    await open();must(await cursor()==='1/7/backward','打开后选区变化 '+await cursor());
    must(await page.evaluate(()=>document.activeElement===window.field&&document.querySelectorAll('.islet-editor-files [data-kind=file]').length===2&&document.querySelectorAll('.islet-editor-files img').length===1),'当前输入或附件丢失');
    await page.evaluate(()=>window.field.setSelectionRange(0,0));await shot('expanded');
    await page.keyboard.insertText('复核');await page.keyboard.press('Escape');await closed();
    must((await draft())==='复核'+words && (await cursor()).startsWith('2/2/'),'收回丢失编辑或光标 '+await cursor());
    must(await page.evaluate(()=>document.querySelectorAll('.islet-ref-tray .islet-ref-chip').length===2&&document.querySelectorAll('.islet-preview').length===1&&document.querySelector('select[aria-label="权限"]').value==='default'),'收回后附件权限改变');
    await page.evaluate(()=>document.execCommand('undo'));must(await draft()===words,'收回后撤销失效');
  },
  '展开时回车只换行，@ 保留原文，输入法和快捷键互不干扰': async()=>{
    await start('短句');await page.keyboard.press('Meta+Shift+e');await page.waitForSelector(expanded);await settle();await page.snapshot();
    await page.keyboard.press('Enter');await page.keyboard.insertText('@');await page.keyboard.insertText('引用说明');
    must(await draft()==='短句\n@引用说明','展开时换行或 @ 被吞掉 '+await draft());
    await page.evaluate(()=>{
      for(const key of ['Escape','Enter','E'])window.field.dispatchEvent(new KeyboardEvent('keydown',{key,code:key==='E'?'KeyE':key,metaKey:true,shiftKey:true,isComposing:true,bubbles:true}));
      window.field.form.requestSubmit();
    });
    await page.keyboard.press('Meta+Enter');
    must(await page.evaluate(()=>!!document.querySelector('.islet-expanded-editor[open]')&&!document.querySelector('.islet-ref-picker')&&!window.ops.includes('startChat')),'组字时收起，误选文件或发送');
    await page.click('.islet-editor-done');await closed();
    await page.keyboard.press('Meta+Shift+e');await page.waitForSelector(expanded);
    await page.keyboard.press('Meta+Shift+e');await closed();
    await page.fill(field,'很长的提问'.repeat(70));await page.waitForSelector('.islet-expand');
    await page.fill(field,'短句');await page.waitForSelector('.islet-expand',{state:'hidden'});
  },
  '短窗深色减动，拖选出界仍保留，单击空白收回，长稿末尾仍可见':async()=>{
    await size(480,485);await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    try{
      await start(words.repeat(4));await patch({theme:'dark'});await page.waitForSelector('html[data-theme=dark]');await open();
      const metrics=await page.evaluate(()=>{
        const el=document.querySelector('.islet-expanded-editor'),r=el.getBoundingClientRect(),box=window.field.getBoundingClientRect();
        return {fits:r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight&&el.clientWidth===el.scrollWidth&&el.clientHeight===el.scrollHeight,
          still:el.getAnimations({subtree:true}).length===0,x:box.x+30,y:box.y+25};
      });
      must(metrics.fits&&metrics.still,'越界或未减动 '+JSON.stringify(metrics));await shot('editor-dark');
      await page.mouse.move(metrics.x,metrics.y,{label:'指向编辑区'});await page.mouse.down({label:'开始选择文字'});
      try {await page.mouse.move(5,metrics.y+23,{label:'拖选至框外'});}finally{await page.mouse.up({label:'在框外松手'});}
      must(await page.evaluate(()=>!!document.querySelector('.islet-expanded-editor[open]')),'拖选导致关闭');
      await page.evaluate(()=>{const el=window.field;el.focus();el.setSelectionRange(el.value.length,el.value.length);});
      await page.mouse.click(4,metrics.y,{label:'点击窗外收起'});await closed();
      must(await page.evaluate(()=>window.field.scrollHeight-window.field.scrollTop-window.field.clientHeight<2),'末尾光标被隐藏');
    }finally{await page.cdp('Emulation.setEmulatedMedia',{features:[]});await size(1280,710);}
  },
});
