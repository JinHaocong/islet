// 使用本地样图核对放大后的真实坐标、动态偏好和弹窗关闭条件，不提交任务。
const resize = (width,height) => page.cdp('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1});
const point = (selector,x=.5,y=.5) => page.evaluate(([selector,x,y])=>{
  const r=document.querySelector(selector).getBoundingClientRect();return [r.left+r.width*x,r.top+r.height*y];
},[selector,x,y]);
const shot=async name=>{
  if (!'{{SHOTS}}') return;
  await page.evaluate(()=>{
    if (document.querySelector('#map-tick')) return;
    const i=document.createElement('i'); i.id='map-tick';i.style.cssText='position:fixed;bottom:0;left:0;height:1px;width:1px;opacity:.01';
    document.body.append(i); i.animate([{backgroundColor:'black'},{backgroundColor:'white'}],{duration:100,iterations:Infinity});
  });
  await page.screenshot({path:'{{SHOTS}}/'+name+'.png'});
};
const watch = async (reduced=false) => {
  await resize(reduced?520:1360,reduced?460:780);
  await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:reduced?'reduce':'no-preference'}]});
  await visit('newtab/claude');await see('最近的会话');await page.snapshot();
  if(reduced)await patch({theme:'dark'});
  await page.setInputFiles('.islet-compose input[type=file]',['newtab','dark-newtab'].map(n=>ROOT+'/design/v8/frames/'+n+'.png'));
  await page.waitForFunction(()=>document.querySelectorAll('.islet-preview').length===2,undefined,{timeout:12000});await page.snapshot();
  await page.click('.islet-files li:first-child .islet-preview');await page.waitForSelector('.iv-stage');await page.snapshot();
  await page.keyboard.press('1');await page.waitForSelector('.iv-map');
  await page.waitForFunction(()=>!document.querySelector('dialog[open]').getAnimations({subtree:true}).some(a=>a.playState==='running'));
  await page.snapshot();
  await page.evaluate(photos=>{
    const stage=document.querySelector('.iv-stage');window.arrivals=[];window.motions=0;
    stage.addEventListener('transitionrun',e=>{if(e.target.matches('.iv-photo')&&e.propertyName==='transform')window.motions++});
    // 在落点显现的首帧读取，避免后台并行测试时错过 390 毫秒的短动画。
    const observer=new MutationObserver(changes=>{
      const el=stage.querySelector('.iv-map-pulse[data-phase=arrival]');
      if(!el||!changes.some(c=>[...c.addedNodes].includes(el)||c.target===el))return;
      const box=el.getBoundingClientRect(), photo=stage.querySelector('.iv-photo').getBoundingClientRect();
      const x=Number(el.dataset.x), y=Number(el.dataset.y), animation=el.getAnimations()[0];
      const exact=Math.abs(box.x+box.width/2-photo.x-x*photo.width)<1 && Math.abs(box.y+box.height/2-photo.y-y*photo.height)<1;
      window.arrivals.push({x,y,exact,covered:el.hasAttribute('data-covered'),duration:animation?.effect.getTiming().duration});
      if(photos && animation){ animation.pause();animation.currentTime=150; }
    });
    observer.observe(stage,{subtree:true,childList:true,attributes:true,attributeFilter:['data-phase']});
  },!!'{{SHOTS}}');
};
const move=(x,y)=>page.mouse.move(x,y,{label:'移动到目标位置'});
const locate=async (x,y)=>page.mouse.click(...await point('.iv-map',x,y),{label:'点击小地图定位'});
const arrival=async (x,y,n=1)=>{
  await page.waitForFunction(n=>window.arrivals.length>=n,n);
  const events=await page.evaluate(()=>window.arrivals),last=events.at(-1);
  must(events.length===n&&last.exact&&Math.abs(last.x-x)<.015&&Math.abs(last.y-y)<.015,'落点偏移或重复 '+JSON.stringify(events));
  return last;
};
const fade=async()=>{
  await page.evaluate(()=>document.querySelector('.iv-map-pulse')?.getAnimations().forEach(a=>a.play()));
  await page.waitForFunction(()=>!document.querySelector('.iv-map-pulse'));
};
const drag=async(from,to,check)=>{
  await move(...from);await page.mouse.down({label:'按住拖动起点'});
  try{await move(...to);if(check)await check();}finally{await page.mouse.up({label:'松开检查落点'});}
};
await runAll({
  '小地图定位按真实像素显示，边缘不强制居中，连续点击只保留最后一次':async()=>{
    await watch();await locate(.642,.24);
    const first=await arrival(.642,.24);
    must(first.duration===390&&await page.evaluate(()=>window.motions>0),'缺少平移动画或落点动效');await shot('map');await fade();
    await page.dblclick('.iv-map');await arrival(.5,.5,2);await fade();
    must(await page.evaluate(()=>document.querySelector('.iv-tools output').textContent==='100%'),'小地图双击误触大图缩放');
    await locate(.978,.963);const edge=await arrival(.978,.963,3);must(edge.covered,'靠边落点被小地图遮挡');await shot('map-edge');
    await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>document.querySelector('.iv-photo').alt.startsWith('dark-newtab')&&!document.querySelector('.iv-map-pulse'));
    await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
  },
  '画圈时拖动小地图不留笔迹，拖出弹窗不会误关，Esc 保护未保存标注':async()=>{
    await watch();await page.keyboard.press('c');
    await drag(await point('.iv-map',.22,.41),await point('.iv-map',.64,.30),async()=>{
      await page.waitForSelector('.iv-map-pulse[data-phase=tracking]');
      must(await page.evaluate(()=>!window.arrivals.length && !document.querySelector('.iv-marks g')&&!document.querySelector('.iv-photo').getAnimations().length),'拖动时已闪烁、平滑过渡或留下笔迹');
    });
    await arrival(.64,.3);await fade();
    await drag(await point('.iv-map',.5,.4),[8,8]);await arrival(0,0,2);await fade();
    const afterDrag=await page.evaluate(()=>({opened:!!document.querySelector('.islet-image-viewer[open]'),stroke:!!document.querySelector('.iv-marks g'),url:location.pathname}));
    must(afterDrag.opened&&!afterDrag.stroke,'拖出弹窗误关或误落笔 '+JSON.stringify(afterDrag));
    await drag(await point('.iv-stage',.42,.35),await point('.iv-stage',.68,.7));await page.waitForSelector('.iv-marks g');
    await locate(.45,.47);await arrival(.45,.47,3);
    await page.keyboard.down('o');
    try{await page.waitForFunction(()=>!!document.querySelector('.iv-stage[data-original]')&&!document.querySelector('.iv-map-pulse'));}
    finally{await page.keyboard.up('o');}
    await page.keyboard.press('Escape');await page.waitForSelector('.iv-discard-box[open]');await page.snapshot();
    await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.iv-discard-box'));
    must(await page.evaluate(()=>document.querySelectorAll('.iv-marks g').length===1),'取消关闭丢失标注');
    await page.keyboard.press('Meta+z');await page.waitForFunction(()=>!document.querySelector('.iv-marks g'));
    await page.mouse.click(8,8,{label:'点击遮罩关闭'});await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
  },
  '深色窄窗减少动态时只画静态环，缩放和取消拖动不留旧提示':async()=>{
    await watch(true);await locate(.64,.25);const here=await arrival(.64,.25);
    must(!here.duration && await page.evaluate(()=>!window.motions && !document.querySelector('dialog[open]').getAnimations({subtree:true}).length),'减动时仍有位移过渡');
    await shot('map-reduced');await fade();
    await drag(await point('.iv-map',.5,.3),await point('.iv-map',.7,.4),async()=>{
      await page.waitForSelector('.iv-map-pulse[data-phase=tracking]');await page.keyboard.press('Escape');
    });
    must(await page.evaluate(()=>!document.querySelector('.iv-map-pulse')&&window.arrivals.length===1),'取消拖动仍提示');
    await locate(.37,.62);await arrival(.37,.62,2);await page.keyboard.press('0');
    await page.waitForFunction(()=>!document.querySelector('.iv-map,.iv-map-pulse'));
    await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
  }
});
