// 会话速览、焦点和跨页转场。后台只读取 sample 提供的临时记录。
const start = async () => { await visit('newtab'); await see('速览'); await page.snapshot(); };
const selected = () => page.evaluate(() => document.querySelector('.islet-recent button[data-selected]')?.dataset.chat);
const picture = async name => {
  if (!'{{SHOTS}}') return;
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished)).then(() => true));
  await page.screenshot({ path: '{{SHOTS}}/' + name + '.png' });
};
await runAll({
  '悬停不读正文，速览不启动会话，前后切换不串内容': async () => {
    await start();
    await page.evaluate(() => {
      window.called = []; const prior=window.isletBrowser.openPipe;
      window.isletBrowser.openPipe = events => { const pipe=prior(events); return { ...pipe, send: bytes => {
        const req=JSON.parse(new TextDecoder().decode(bytes.subarray(4))); window.called.push(req.op); pipe.send(bytes);
      }}; };
    });
    await page.hover('.islet-recent button:first-child');
    await until(async () => await selected() === CHATS.page, '第一条高亮');
    await picture('brackets');
    const rects=await page.evaluate(()=>{const get=s=>document.querySelector(s).getBoundingClientRect();const a=get('.islet-focus-corners'), b=get('.islet-recent strong');return [a.left-b.left,a.top-b.top,a.right-b.right,a.bottom-b.bottom]});
    must(rects.every((v,i)=>Math.abs(v-[-8,-5,8,5][i])<2), '四角位置不对 '+rects);
    must(await page.evaluate(()=>!window.called.includes('peekChat')), '悬停就读取内容');
    await page.keyboard.press('Space'); await see('从 0 开始计算'); await picture('peek');
    await page.keyboard.press('ArrowDown'); await see('已升级，构建通过'); await gone('从 0 开始计算');
    await page.keyboard.press('ArrowUp'); await see('从 0 开始计算');
    await page.keyboard.press('Escape'); await gone('关闭速览');
    must(await page.evaluate(()=>window.called.every(op=>op==='peekChat')), '速览执行了额外操作');
    must(await page.evaluate(()=>document.activeElement.dataset.chat)===CHATS.page,'退出速览未返回列表');
  },
  '输入和候选期间不劫持空格，方向键与速览打开真实聊天，字标返回首页': async () => {
    await start(); await page.fill('.islet-web-row input','保留');
    await page.hover('.islet-recent button:first-child'); await page.keyboard.press('Space');
    must(await page.evaluate(()=>document.querySelector('.islet-web-row input').value.includes(' ')&&!document.querySelector('dialog[open]')), '输入空格被占用');
    await page.fill('.islet-web-row input','');
    await page.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:' ',isComposing:true,bubbles:true})));
    must(await page.evaluate(()=>!document.querySelector('dialog[open]')),'输入法候选误触速览');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space'); await see('从 0 开始计算');
    await page.evaluate(()=>{window.transitions=[];const native=document.startViewTransition.bind(document);document.startViewTransition=(fn)=>{const t=native(fn);t.ready.then(()=>window.transitions.push('ready'),()=>window.transitions.push('skipped'));return t;};});
    await page.keyboard.press('Enter'); await show('从 0 开始计算');
    must(await place()==='claude/'+CHATS.page,'打开的不是原会话');
    await until(()=>page.evaluate(()=>window.transitions.includes('ready')), '字标共享转场');
    await click('button', '返回首页'); await see('继续 Claude 会话');
    await until(()=>page.evaluate(()=>window.transitions.filter(s=>s==='ready').length===2),'返回转场');
  },
  '减动偏好下可直接打开，窄窗深色速览独立于输入草稿': async () => {
    await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await page.cdp('Emulation.setDeviceMetricsOverride',{width:760,height:535,deviceScaleFactor:1,mobile:false});
    await visit('newtab/claude'); await see('速览'); await page.snapshot(); await patch({theme:'dark'});
    await page.fill('.islet-compose textarea','第一行\n第二行'); await click('button','速览'); await see('另开会话');
    await until(()=>page.evaluate(()=>!!document.querySelector('.islet-peek-answer')), '原文'); await picture('peek-dark');
    must(await page.evaluate(()=>{const p=document.querySelector('.islet-peek');return p.getAnimations({subtree:true}).length===0&&p.offsetWidth<=innerWidth&&p.offsetHeight<=innerHeight;}),'窄窗或减动失效');
    await page.keyboard.press('Escape'); await gone('另开会话');
    must(await page.evaluate(()=>document.querySelector('textarea').value)==='第一行\n第二行','草稿被清空');
  },
});
