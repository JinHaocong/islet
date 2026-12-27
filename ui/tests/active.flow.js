// 只给测试页的状态通道追加可控的运行状态。速览仍然通过后台读取临时聊天。
const install=()=>{
  const send=WebSocket.prototype.send;
  window.calls=[];
  WebSocket.prototype.send=function(bytes){
    if(this.url.endsWith('/islet-bridge')){
      const request=JSON.parse(new TextDecoder().decode(bytes.subarray(4)));
      if(request.op==='watch'){
        const next=this.onmessage;
        let pending=new Uint8Array(0);
        this.onmessage=event=>{
          if(window.simulated)return;
          const data=new Uint8Array(event.data),combined=new Uint8Array(pending.length+data.length);
          combined.set(pending);combined.set(data,pending.length);pending=combined;
          if(pending.length<4)return;
          const length=new DataView(pending.buffer).getUint32(0);
          if(pending.length<4+length)return;
          const reply=JSON.parse(new TextDecoder().decode(pending.slice(4,4+length)));
          pending=pending.slice(4+length);
          window.simulated=(entries)=>{
            reply.state.sessions=entries.map(([chat,activity])=>({chat,activity,session:'test-'+chat,place:{kind:'islet'},started:Date.now(),cwd:reply.state.chats.find(c=>c.chat===chat).cwd}));
            const body=new TextEncoder().encode(JSON.stringify(reply)),frame=new Uint8Array(body.length+4);
            new DataView(frame.buffer).setUint32(0,body.length);frame.set(body,4);
            next(new MessageEvent('message',{data:frame.buffer}));
          };
          window.simulated([]);
        };
      }else window.calls.push(request.op);
    }
    return send.call(this,bytes);
  };
};
await page.cdp('Page.addScriptToEvaluateOnNewDocument',{source:`(${install})()`});
const sample=[[CHATS.page,'waiting'],[CHATS.dark,'waiting'],[CHATS.vite,'running']];
const update=entries=>page.evaluate(entries=>window.simulated(entries),entries);
const current=()=>page.evaluate(()=>document.querySelector('.islet-active-card')?.dataset.chat);
const present=chat=>until(async()=>await current()===chat,'展示活跃会话 '+chat);
const card='.islet-active-card';
const begin=async()=>{
  await visit('newtab/claude');await see('最近的会话');await page.snapshot();
  await page.evaluate(()=>{window.opened=[];window.isletBrowser.showPage=async(path,newTab)=>{window.opened.push([path,newTab]);return true;}});
  await update(sample);await present(CHATS.page);await page.snapshot();
};
const shot=async name=>{if('{{SHOTS}}'){await page.evaluate(()=>Promise.allSettled(document.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished)).then(()=>true));await page.screenshot({path:'{{SHOTS}}/'+name+'.png'});}};
await runAll({
 '待确认优先、卡片去重、键盘速览与原稿保护':async()=>{
   await begin();await page.fill('.islet-compose textarea','请核对移动端的文章列表，先给我一份修改建议。');await shot('active');
   must(await page.evaluate(()=>document.querySelectorAll('.islet-recent button').length===2 && !window.calls.includes('peekChat')),'重复展示或自动读正文');
   await page.keyboard.press('ArrowRight');must(await current()===CHATS.page,'劫持输入键');
   await page.focus(card);await page.keyboard.press('ArrowRight');await present(CHATS.dark);await page.keyboard.press('Space');await see('已经加好');
   await page.keyboard.press('ArrowDown');await see('已升级');await page.keyboard.press('Escape');await present(CHATS.vite);
   must(await page.evaluate(()=>document.activeElement.classList.contains('islet-active-card')),'速览未还焦');
   await page.keyboard.press('Enter');await until(()=>page.evaluate(()=>window.opened.length===1),'打开任务');
   must(await page.evaluate(chat=>window.opened[0][0]==='claude/'+chat&&window.opened[0][1]&&document.querySelector('textarea').value.includes('移动端'),CHATS.vite),'打开错误或丢失原稿');
   await click('.islet-active-fold');await see('展开全部');await click('button','展开全部');must(await page.evaluate(()=>document.querySelectorAll('.islet-recent button').length===5),'折叠后没有恢复完整列表');
 },
 '横向拖动不打开任务，状态重排保留选择，按下后换卡不误开':async()=>{
   await begin();const [x,y]=await page.evaluate(()=>{const r=document.querySelector('.islet-active-card').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]});
   await page.mouse.move(x,y,{label:'定位任务卡片'});await page.mouse.down({label:'按住任务卡片'});
   try{await page.mouse.move(x-115,y,{label:'拖动切换任务'})}finally{await page.mouse.up({label:'松开完成切换'})}
   await present(CHATS.dark);await update([[CHATS.page,'running'],[CHATS.dark,'waiting'],[CHATS.vite,'waiting']]);await present(CHATS.dark);
   await page.mouse.down({label:'按住当前任务'});
   try{await update([[CHATS.page,'running'],[CHATS.vite,'waiting']]);await present(CHATS.vite)}finally{await page.mouse.up({label:'任务结束后松手'})}
   must(await page.evaluate(()=>!window.opened.length),'切换时误开任务');await update([]);await gone('活跃会话');
 },
 '窄窗所有任务都在运行时可速览和折叠，减动时不平移':async()=>{
   await begin();await page.cdp('Emulation.setDeviceMetricsOverride',{width:455,height:545,deviceScaleFactor:1,mobile:false});
   await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
   await update(Object.values(CHATS).map(chat=>[chat,'running']));await gone('最近的会话');await page.snapshot();await page.focus(card);await page.keyboard.press('ArrowRight');await shot('active-small');
   must(await page.evaluate(()=>{const b=document.querySelector('.islet-active');return b.scrollWidth===b.clientWidth&&!b.querySelector('.islet-active-slide').getAnimations().length}),'卡片窄窗溢出或仍有动画');
   await page.keyboard.press('Space');await page.waitForSelector('.islet-peek[open]');await page.keyboard.press('Escape');await click('.islet-active-fold');await see('最近的会话');
 },
});
