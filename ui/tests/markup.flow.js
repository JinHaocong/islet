// 只用本地设计稿与图标验证圈注的状态和视口，不发起 Claude 任务。
const viewport = (width, height) => page.cdp('Emulation.setDeviceMetricsOverride', {width, height, mobile:false, deviceScaleFactor:1});
const settle = () => page.waitForFunction(() => !document.querySelector('dialog[open]')?.getAnimations({subtree:true}).some(a=>a.playState==='running'));
const shot = async name => {
  if (!'{{SHOTS}}') return;
  await settle();
  await page.evaluate(()=>{
    if (document.querySelector('#markup-tick')) return;
    const i=document.createElement('i');i.id='markup-tick';i.style.cssText='position:fixed;bottom:0;left:0;height:1px;width:1px;opacity:.01';
    document.body.append(i);i.animate([{backgroundColor:'black'},{backgroundColor:'white'}],{duration:100,iterations:Infinity});
  });
  await page.screenshot({path:'{{SHOTS}}/'+name+'.png'});
};
const point = (selector,x=.5,y=.5) => page.evaluate(([selector,x,y])=>{
  const r=document.querySelector(selector).getBoundingClientRect();return [r.x+r.width*x,r.y+r.height*y];
},[selector,x,y]);
const draw = async (from,to,cancel=false) => {
  const a=await point('.iv-photo',...from),b=await point('.iv-photo',...to);
  await page.mouse.move(...a,{label:'指向起笔位置'});await page.mouse.down({label:'按下开始标注'});
  try {
    await page.mouse.move(...b,{label:'拖动标注到目标'});
    if(cancel)await page.keyboard.press('Escape');
  } finally { await page.mouse.up({label:'松开结束本笔'}); }
};
const strokes=()=>page.evaluate(()=>[...document.querySelectorAll('.iv-marks > g')].map(g=>g.dataset.stroke).join(','));
const applied=()=>page.evaluate(()=>[...document.querySelectorAll('.islet-files li')].map(li=>li.hasAttribute('data-marked')?'1':'0').join(''));
const press=key=>page.keyboard.press(key);
const showFirst=async()=>{
  await page.snapshot();await page.click('.islet-files li:first-child .islet-preview');
  await page.waitForSelector('.islet-image-viewer[open]');await settle();
  await page.snapshot();
};
const closed=()=>page.waitForFunction(()=>!document.querySelector('.islet-image-viewer'));
const attachments=async(n=2)=>{
  await visit('newtab/claude');await see('最近的会话');await page.snapshot();
  await page.fill('.islet-compose textarea','核对截图上的灯塔和搜索框');
  const pictures=['newtab','dark-newtab'].map(name=>ROOT+'/design/v8/frames/'+name+'.png');
  const icon=ROOT+'/chromium/files/chrome/app/theme/chromium/product_logo_128.png';
  await page.setInputFiles('.islet-compose input[type=file]',[...pictures,...Array(6).fill(icon)].slice(0,n));
  await page.waitForFunction(n=>document.querySelectorAll('.islet-preview').length===n,n,{timeout:12000});await showFirst();
};
await runAll({
  '截图绘制、取消落笔、按住对照，缩放平移后笔迹仍对齐':async()=>{
    await viewport(1360,780);await attachments();
    must(await page.evaluate(()=>document.querySelector('[data-tool=pan]').getAttribute('aria-pressed')==='true' && document.querySelector('.iv-apply').disabled),'初始模式不是平移或可重复生成');
    await page.click('[data-tool=circle]');await page.click('.iv-stage');
    await draw([.42,.3],[.66,.43],true);must(await strokes()===''&&await page.evaluate(()=>!!document.querySelector('.islet-image-viewer[open]')),'单击或取消时误落笔、退出');
    await draw([.593,.16],[.691,.379]);await press('a');await draw([.842,.631],[.765,.532]);
    must(await strokes()==='circle,arrow','画圈或箭头顺序错误');
    must(await page.evaluate(()=>document.querySelectorAll('.iv-strip [aria-pressed=true] .iv-mini-marks path').length===2),'缩略图未标记');
    await shot('markup');
    await page.mouse.move(...await point('.iv-original'),{label:'移到看原图'});await page.mouse.down({label:'按住只看原图'});
    try {must(await page.evaluate(()=>getComputedStyle(document.querySelector('.iv-marks')).visibility==='hidden'),'笔迹仍可见');}
    finally {await page.mouse.up({label:'松开重显标注'});}
    await page.focus('.iv-undo');await page.keyboard.down('o');
    try {
      await page.waitForSelector('.iv-stage[data-original]');
      must(await page.evaluate(()=>!!document.activeElement.closest('.islet-image-viewer') && !document.activeElement.matches(':disabled')), '对照时禁用了当前焦点，无法收回松键事件');
    } finally { await page.keyboard.up('o'); }
    await page.waitForFunction(()=>!document.querySelector('.iv-stage[data-original]'),undefined,{timeout:1400});
    const paths=()=>page.evaluate(()=>[...document.querySelectorAll('.iv-marks path')].map(p=>p.getAttribute('d')).join('/'));
    const original=await paths();await press('h');await press('1');await settle();await draw([.55,.45],[.44,.55]);
    must(original===await paths() && await page.evaluate(()=>{
      const a=document.querySelector('.iv-photo').getBoundingClientRect(),b=document.querySelector('.iv-marks').getBoundingClientRect();
      return document.querySelectorAll('.iv-map .iv-mini-marks path').length===2 && a.x===b.x && a.y===b.y && a.width===b.width && a.height===b.height && getComputedStyle(document.querySelector('.iv-marks')).visibility==='visible';
    }),'放大或平移后笔迹偏移');
    await press('Meta+z');must(await strokes()==='circle','⌘Z 未撤销最后一笔');await page.click('.iv-undo');
    must(await strokes()===''&&await page.evaluate(()=>document.querySelector('.iv-apply').disabled),'撤销完仍可应用');
    await press('Escape');await closed();
  },
  '多图逐张确认，撤销、退出保护和放弃均不会修改别的附件':async()=>{
    await viewport(1240,730);await attachments();
    await press('c');await draw([.59,.17],[.70,.39]);await press('ArrowRight');must(await strokes()==='','切图串笔迹');
    await page.click('[data-tool=arrow]');await draw([.8,.43],[.71,.51]);await draw([.4,.24],[.5,.4]);await page.click('.iv-undo');
    must(await strokes()==='arrow','第二张撤销不正确');await press('ArrowLeft');
    must(await strokes()==='circle'&&await page.evaluate(()=>document.querySelectorAll('.iv-strip button[data-pending]').length===2),'图间丢笔迹或未提示待确认');
    await page.click('.iv-apply');await page.waitForSelector('.iv-next');
    must(await applied()==='10'&&await strokes()==='arrow','应用当前图误改了相邻图');await shot('markup-next');
    await press('Escape');await page.waitForSelector('.iv-discard-box[open]');await page.snapshot();
    must(await page.evaluate(()=>document.activeElement.classList.contains('iv-resume')),'放弃标注默认焦点错误');
    await press('Escape');await page.waitForFunction(()=>!document.querySelector('.iv-discard-box'));must(await strokes()==='arrow','继续编辑时丢失标注');
    await press('Escape');await page.waitForSelector('.iv-discard');await page.click('.iv-discard');await closed();
    must(await applied()==='10'&&await page.evaluate(()=>document.querySelector('.islet-compose textarea').value==='核对截图上的灯塔和搜索框'),'放弃时影响了副本或任务');
    await showFirst();must(await strokes()==='circle'&&await page.evaluate(()=>document.querySelector('.iv-apply').disabled),'重开后无法编辑笔迹');
    await page.click('.iv-undo');await see('恢复原图');await page.click('.iv-apply');await closed();must(await applied()==='00','撤销至空后没有恢复原图');
  },
  '窄窗八图、英文深色、系统减动下工具仍可用':async()=>{
    await viewport(520,460);await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    try {
      await attachments(8);await patch({theme:'dark',uiLanguage:'en'});await page.waitForSelector('html[lang=en]');
      await press('ArrowLeft');await press('c');await draw([.12,.12],[.85,.78]);
      must(await strokes()==='circle','小图画圈失败');
      const layout=()=>page.evaluate(()=>{
        const box=document.querySelector('.islet-lightbox'), strip=box.querySelector('.iv-strip').getBoundingClientRect(), thumb=box.querySelector('.iv-strip button:last-child').getBoundingClientRect();
        return box.scrollWidth<=box.clientWidth && box.scrollHeight<=box.clientHeight && thumb.x>=strip.x-1&&thumb.right<=strip.right+1 &&
          box.getAnimations({subtree:true}).length===0 && !/[\u4e00-\u9fff]/.test(box.innerText);
      });
      must(await layout(),'英文工具或缩略图超出窄窗、仍有动画或未译词条');await shot('markup-narrow');
      await page.click('.iv-apply');await closed();must(await applied()==='00000001','末张标注未单独生效');
    } finally {await page.cdp('Emulation.setEmulatedMedia',{features:[]});await patch({theme:'light',uiLanguage:'zh'});}
  },
});
