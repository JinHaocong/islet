// 真实附件组件，图片来自项目自己的演示稿。测试仅在临时资料中进行，不发送任务。
const viewport = (width, height) => page.cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
const shot = async name => { if ('{{SHOTS}}') {
    await page.evaluate(()=>{const i=document.createElement('i'); i.style.cssText='position:fixed;bottom:0;left:0;height:1px;width:1px;opacity:.01';document.body.append(i); i.animate([{backgroundColor:'black'},{backgroundColor:'white'}],{duration:100,iterations:Infinity})});
    await page.screenshot({path:'{{SHOTS}}/'+name+'.png'});
  } };
const settle = async () => page.waitForFunction(() => !document.querySelector('dialog[open]')?.getAnimations({subtree:true}).some(a=>a.playState==='running'));
const point = (selector, x = .5, y = .5) => page.evaluate(([selector,x,y]) => {
  const r = document.querySelector(selector).getBoundingClientRect(); return [r.x + r.width*x,r.y + r.height*y];
}, [selector,x,y]);
const image = async () => {
  await settle();
  return page.evaluate(()=>{
    const photo=document.querySelector('.iv-photo'), box=photo.getBoundingClientRect(), frame=document.querySelector('.iv-stage').getBoundingClientRect();
    return {name:photo.alt, x:(frame.left+frame.width/2-box.left)/box.width, y:(frame.top+frame.height/2-box.top)/box.height,
      scale:box.width/photo.naturalWidth, label:document.querySelector('.iv-tools output').textContent};
  });
};
const near = (a,b) => Math.abs(a-b) < .002;
const same = (a,b) => near(a.x,b.x)&&near(a.y,b.y)&&near(a.scale,b.scale);
const openPictures = async (extra=0) => {
  await visit('newtab/claude'); await see('最近的会话'); must((await page.snapshot()).includes('添加图片'),'缺少附件操作');
  await page.fill('.islet-compose textarea','保留这段任务');
  const photos=['newtab','dark-newtab'].map(name=>ROOT+'/design/v8/frames/'+name+'.png');
  const icon=ROOT+'/chromium/files/chrome/app/theme/chromium/product_logo_128.png';
  await page.setInputFiles('.islet-compose input[type=file]',[...photos,...Array(extra).fill(icon)]);
  await page.waitForFunction(n => document.querySelectorAll('.islet-preview').length === n,2+extra,{timeout:12000});
  await page.snapshot();
  await page.click('.islet-files li:first-child .islet-preview'); await page.waitForSelector('.islet-image-viewer[open]');
  must((await page.snapshot()).includes('图片查看区'),'缺少查看区'); await settle();
};
const home = async () => { await visit('newtab'); await see('更多会话'); must((await page.snapshot()).includes('切换深浅色'),'找不到主题入口'); };
const menu = async expanded => page.waitForFunction(value => document.querySelector('.islet-appearance').getAttribute('aria-expanded')===String(value),expanded);
await runAll({
  '图片可滚轮缩放、双击、拖动、切图、定位，保留原任务':async()=>{
    await viewport(1360,780); await openPictures(1);
    const fit=await image(); must(fit.scale<1 && near(fit.x,.5)&&near(fit.y,.5),'未适应窗口 '+JSON.stringify(fit));
    await page.dblclick('.iv-stage'); must((await image()).label==='100%','双击未回原大');
    await page.dblclick('.iv-stage'); must((await image()).label==='200%','双击未放大');
    const [x,y]=await point('.iv-stage');
    await page.mouse.move(x,y,{label:'移动至图片中央'}); await page.mouse.down({label:'抓住图片'});
    try{ await page.mouse.move(x-182,y+96,{label:'拖动查看灯塔'}); }finally{ await page.mouse.up({label:'松开图片'}); }
    const view=await image(); must(view.x>.52 && view.y<.48,'未平移 '+JSON.stringify(view));
    await page.keyboard.press('ArrowRight'); const dark=await image();
    must(dark.name.startsWith('dark-newtab') && same(dark,view),'切换后丢失观察点 '+JSON.stringify([view,dark]));
    await page.keyboard.press('ArrowRight'); const icon=await image();
    must(icon.name.includes('product_logo') && icon.label==='200%'&&near(icon.x,.5),'不同尺寸边界错误');
    await page.keyboard.press('ArrowLeft'); must(same(await image(),dark),'小图覆盖大图观察点');
    await page.snapshot(); await page.click('.iv-map'); const center=await image();
    must(near(center.x,.5)&&near(center.y,.5),'小图无法定位 '+JSON.stringify(center));
    const [mx,my] = await point('.iv-map',.632,.334); await page.mouse.click(mx,my,{label:'小图定位灯塔'});
    await until(async()=> (await image()).x>.6,'小图移动'); await shot('zoom-compare');
    const anchor=await point('.iv-stage',.66,.36);
    const relative=()=>page.evaluate(([x,y])=>{const r=document.querySelector('.iv-photo').getBoundingClientRect();return [(x-r.x)/r.width,(y-r.y)/r.height]},anchor);
    await page.mouse.move(...anchor,{label:'移动到局部细节'});const before=await relative();await page.mouse.wheel(0,-120,{label:'以指针位置放大'});
    await until(async()=> (await image()).scale>2,'滚轮放大'); const after=await relative();
    must(before.every((v,i)=>near(v,after[i])),'指针锚点偏移');
    await page.keyboard.press('0');must(same(fit,await image()),'未回到适应窗口');
    await page.keyboard.press('1');must((await image()).label==='100%','未回到原大');
    await page.keyboard.press('Escape'); await page.waitForFunction(()=>!document.querySelector('.islet-image-viewer[open]'));
    must(await page.evaluate(()=>document.activeElement.classList.contains('islet-preview')&&document.querySelector('textarea').value==='保留这段任务'&&document.querySelectorAll('.islet-preview').length===3),'关闭后焦点、任务或附件丢失');
  },
  '窄窗八张图片可切换，减动时暂停过渡':async()=>{
    await viewport(520,460);await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    try {
      await openPictures(6); await page.keyboard.press('ArrowLeft');
      must(await page.evaluate(()=>{
        const box=document.querySelector('.islet-lightbox'), b=box.getBoundingClientRect(), strip=document.querySelector('.iv-strip').getBoundingClientRect(), thumb=document.querySelector('.iv-strip button:last-child').getBoundingClientRect();
        return thumb.x>=strip.x&&thumb.right<=strip.right+1&&b.x>0&&b.right<=innerWidth&&b.bottom<=innerHeight&&box.scrollWidth<=box.clientWidth&&box.getAnimations({subtree:true}).length===0;
      }),'窄窗布局未正确定位最后一张或仍有动画');
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('1'); await shot('zoom-narrow');
      await page.keyboard.press('Escape'); await page.waitForFunction(()=>!document.querySelector('.islet-image-viewer[open]'));
    }finally{await page.cdp('Emulation.setEmulatedMedia',{features:[]});}
  },
  '主题长按有延迟指示，移出或 Esc 取消不切色，松手保留菜单':async()=>{
    await viewport(1280,710);await home();const button='.islet-appearance';const [x,y]=await point(button);
    const check=()=>page.evaluate(()=>document.documentElement.dataset.theme==='light'&& !document.querySelector('.islet-appearance[data-holding]'));
    await page.mouse.move(x,y,{label:'指向月亮按钮'});await page.mouse.down({label:'开始长按'});
    try {
      const timing=await page.evaluate(()=>document.querySelector('.islet-appearance').getAnimations({subtree:true}).find(a=>a.animationName==='islet-hold')?.effect.getTiming());
      must(timing?.delay===120&&timing.duration===210,'进度环计时不正确 '+JSON.stringify(timing));
      await page.mouse.move(x-71,y,{label:'移出取消长按'}); await page.mouse.move(x,y,{label:'回到按钮'});
    }finally{await page.mouse.up({label:'松开取消'});}
    await menu(false);must(await check(),'移出又松手时误切色');
    await page.mouse.down({label:'开始第二次长按'});
    try{await page.keyboard.press('Escape');}finally{await page.mouse.up({label:'取消后松开'});}
    await menu(false);must(await check(),'按 Esc 时误切色');
    await page.mouse.down({label:'长按展开主题'});
    try{await menu(true);}finally{await page.mouse.up({label:'松手保留菜单'});}
    await menu(true); must(await check(),'长按展开后误切换');
    await page.keyboard.press('Escape');await menu(false);await page.click(button);await until(()=>config().theme==='dark','正常单击切深色');
  },
});
