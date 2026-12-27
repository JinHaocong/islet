// 只用 sample 的临时项目、模拟访达。截获测试页的剪贴板接口，不读写系统剪贴板。
const root = at('MyProject/my-blog'), first = 'src/pages/Posts.tsx', second = 'src/pages/archive/Posts.tsx';
const old = 'src/pages/Pagination.tsx', moved = 'src/components/Pagination.tsx', note = 'docs/文章 分页.md';
const draft = '对比新旧列表页，确认分页组件是否还在重复请求。';
const fixture = (path, bytes) => {
  mkdirSync(root + '/' + path.slice(0, path.lastIndexOf('/')), { recursive: true });
  writeFileSync(root + '/' + path, 'x'.repeat(bytes));
};
const resize = (width, height) => page.cdp('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1});
const names = () => page.evaluate(() => [...document.querySelectorAll('.islet-ref-tray .islet-ref-chip')].map(el => el.title));
const selected = () => page.evaluate(() => document.querySelector('.islet-ref-path b')?.textContent);
const shot = async name => {
  if (!'{{SHOTS}}') return;
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations===1).map(a => a.finished)).then(() => true));
  await page.screenshot({path:`{{SHOTS}}/${name}.png`});
};
const chip = file => `.islet-ref-tray .islet-ref-name[title="${file}"]`;
const start = async files => {
  fixture(first,6349); fixture(second,5018); fixture(old,3174); fixture(note,80);
  await visit('newtab/claude'); await see('最近的会话'); await page.snapshot();
  await page.evaluate(() => {
    window.copied = [];
    Object.defineProperty(navigator, 'clipboard', {value:{writeText:async value => {
      if(window.rejectCopy) throw Error('denied'); window.copied.push(value);
    }}});
  });
  await choose('项目',root); await page.fill('.islet-compose textarea', draft); await click('button','引用项目文件');
  await see('Posts.tsx'); await page.snapshot();
  for(const path of files) await click('[role=option]',path);
  await click('.islet-ref-insert'); await until(async()=> (await names()).join()===files.join(), '按原顺序插入');
  await page.snapshot();
};
const checkDraft = async () => must(await page.evaluate(() => document.querySelector('.islet-compose textarea').value)===draft &&
   await place()==='newtab/claude','原文改变或意外发送');
const inspect = async file => {
  await page.click(chip(file)); await until(async () => await selected()===file,'详情对应路径'); await page.snapshot();
};
await runAll({
  '文件名展开详情，方向键区分同名路径，复制和访达只操作所选项，只有叉号移除':async()=>{
    await start([first,second,old]);
    renameSync(`${root}/${old}`,`${root}/${old}.moved`);
    try {
      await inspect(first); await see('6.2 KB'); await see('已失效'); await shot('refs');
      must(await page.evaluate(()=>document.querySelector('.islet-ref-path').textContent)==='~/MyProject/my-blog/'+first,'未展示项目和完整路径');
      await page.click('.islet-ref-copy');await see('已复制');
      must(await page.evaluate(()=>window.copied.join())===first,'复制包含了本机路径');
      await page.keyboard.press('ArrowRight');await until(async()=>await selected()===second,'下一项'); await see('4.9 KB'); await page.snapshot();
      await page.click('.islet-ref-reveal'); await see('已定位');
      must(readFileSync(at('opened'),'utf8').trim().split('\n').at(-1)==='-R '+root+'/'+second,'访达目标错误或执行了文件');
      await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.islet-ref-info'));
      must(await page.evaluate(()=>document.activeElement.title)===second,'Esc 没有返回原引用');
      must((await names()).join()===[first,second,old].join(),'只核对却丢失引用');
      await page.snapshot(); await click('.islet-ref-remove','移除引用 '+second);
      must((await names()).join()===[first,old].join(),'移除了另一个同名项');await checkDraft();
    } finally { renameSync(`${root}/${old}.moved`,`${root}/${old}`); }
  },
  '提交失败逐项标记，取消保留失效引用，替换原位不动其他文件':async()=>{
    await start([first,old,second]);
    mkdirSync(root+'/src/components',{recursive:true}); renameSync(root+'/'+old,root+'/'+moved);
    try {
      await click('button','开始会话'); await see('项目文件不可用'); await see('已失效');
      must(await page.evaluate(()=>[...document.querySelectorAll('.islet-ref-chip[data-missing]')].map(b=>b.title).join())===old,'失效项标记不准确');
      await inspect(old);await see('重新选择');await shot('refs-missing');
      await page.click('.islet-ref-replace'); await page.waitForSelector('.islet-ref-picker[data-replace]'); await see('src/components'); await page.snapshot();
      must(await page.evaluate(()=>document.querySelector('.islet-ref-search').value)==='Pagination.tsx','未预填旧文件名');
      await shot('refs-replace');await page.keyboard.press('Escape');
      must((await names()).join()===[first,old,second].join() && await page.evaluate(()=>document.activeElement.title)===old,'取消时原引用或焦点丢失');
      await inspect(old); await page.click('.islet-ref-replace'); await see('src/components'); await page.keyboard.press('Enter');
      await until(async()=> (await names()).join()===[first,moved,second].join(),'原位替换'); await gone('已失效');
      must(await page.evaluate(()=>document.activeElement.tagName)==='TEXTAREA','替换后无法继续编辑');await checkDraft();
      await page.snapshot(); await inspect(moved); await see('3.1 KB'); await shot('refs-repaired');
    } finally { renameSync(root+'/'+moved,root+'/'+old); }
  },
  '满选八项仍能替换失效文件，已引用路径不可重复选':async()=>{
    const extra = ['src/1.md','src/2.md','src/3.md','src/4.md','src/5.md'];
    extra.forEach(path=>fixture(path,57));
    const files=[first,second,...extra,old]; await start(files);
    mkdirSync(root+'/src/components',{recursive:true}); renameSync(root+'/'+old,root+'/'+moved);
    try {
      await inspect(old);await see('重新选择');await page.snapshot();await page.click('.islet-ref-replace');
      await page.waitForSelector('.islet-ref-search');await page.snapshot();await page.fill('.islet-ref-search','Posts.tsx');
      await until(()=>page.evaluate(()=>document.querySelectorAll('.islet-ref-results [role=option]:disabled').length===2),'屏蔽重复选项');
      must(await page.evaluate(()=>document.querySelector('.islet-ref-insert').disabled),'满选时仍允许重复插入');
      await page.fill('.islet-ref-search','components/');await see('src/components');await page.snapshot();await page.click('.islet-ref-insert');
      await until(async()=> (await names()).join()===[first,second,...extra,moved].join(),'八项替换'); await checkDraft();
    } finally { renameSync(root+'/'+moved,root+'/'+old); }
  },
  '深色窄窗减动，复制失败手动选区只含相对路径，重试后反馈恢复':async()=>{
    await start([first,second,note]);await resize(430,466); await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    try {
      await patch({theme:'dark'});await page.waitForSelector('html[data-theme=dark]'); await page.snapshot();
      await inspect(note);await see('80 B'); await page.evaluate(()=>{window.rejectCopy=true});await page.click('.islet-ref-copy');await see('选中的相对路径');
      must(await page.evaluate(()=>window.getSelection().toString())===note,'手动复制选中了绝对路径');
      const layout=await page.evaluate(()=>{
        const el=document.querySelector('.islet-ref-info'),r=el.getBoundingClientRect();
        return [r.top,innerHeight-r.bottom,r.left,innerWidth-r.right,el.clientWidth-el.scrollWidth,-el.getAnimations({subtree:true}).length];
      });
      must(layout.every(n=>n>=0),'窄窗或减动异常 '+layout);await shot('refs-narrow');
      await page.evaluate(()=>{window.rejectCopy=false});await page.click('.islet-ref-copy');await see('已复制');
      must(await page.evaluate(()=>window.copied.join())===note,'复制内容不完整');
      await patch({uiLanguage:'en'}); await page.waitForSelector('html[lang=en]'); await see('Show in Finder'); await gone('Copied'); await see('Copy relative path');
      await page.keyboard.press('Escape'); await checkDraft();
    } finally {await resize(1280,710);await page.cdp('Emulation.setEmulatedMedia',{features:[]}); await patch({theme:'light',uiLanguage:'zh'});}
  },
});
