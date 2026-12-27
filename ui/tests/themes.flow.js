// 设置改动只保存至临时用户目录。使用 ISLET_BUILT=1 scripts/test-ui.sh themes。
const entry='.islet-appearance';
const menu='.islet-theme-choices';
const picker='.islet-theme-picker button';
const darkChoice=picker + ':nth-of-type(2)';
const selectedTheme=()=>page.evaluate(()=>document.documentElement.dataset.theme);
const mirrorNight=()=>page.evaluate(()=>document.querySelector('.islet-mirror-sheet').dataset.night==='true');
const menuState=async open=>until(()=>page.evaluate(open=>document.querySelector('.islet-appearance').getAttribute('aria-expanded')===String(open),open),open?'主题展开':'主题关闭');
const waitEffect=()=>page.waitForFunction(()=>!document.querySelector('.islet-mirror-sheet, .islet-theme-fan')?.getAnimations({subtree:true}).some(a=>a.playState==='running'&&a.effect?.getTiming().iterations===1));
const picture=async name=>{if('{{SHOTS}}'){await waitEffect();await page.screenshot({path:'{{SHOTS}}/'+name+'.png'})}};
const openThemes=async()=>{await visit('settings/appearance');await see('新标签页预览');must((await page.snapshot()).includes('跟随系统'),'主题选项不可用')};
const openHome=async()=>{await visit('newtab');await see('更多会话');must((await page.snapshot()).includes('切换深浅色'),'找不到主题入口')};
const tests={
  '悬停只试色，Esc 取消，方向键选择后确认才保存':async()=>{
    await openThemes();await picture('themes-day');
    await page.hover(darkChoice);await see('预览深色');await picture('themes-trial');
    must(await mirrorNight()&&await selectedTheme()==='light'&&config().theme==='light','悬停改变真实主题');
    await page.keyboard.press('Escape');await see('新标签页预览');must(!await mirrorNight(),'Esc 未撤销试色');
    await page.focus(picker+':first-of-type');await page.keyboard.press('ArrowRight');await see('预览深色');
    await page.keyboard.press('Enter');await until(async()=>await selectedTheme()==='dark'&&config().theme==='dark','选择深色');await picture('themes-night');
    await page.keyboard.press('ArrowLeft');await see('预览浅色');must(!await mirrorNight()&&await selectedTheme()==='dark','深色外框内预览浅色');
    await page.keyboard.press('Escape');await see('新标签页预览');must(await mirrorNight(),'撤回浅色');
    await page.click(picker+':first-of-type');await until(async()=>await selectedTheme()==='light','选回浅色');
  },
  '新标签页切换保留单击，右键与方向键能选系统或取消':async()=>{
    await openHome();await page.click(entry);await until(async()=>await selectedTheme()==='dark','单击切换');
    await page.click(entry, {button:'right'});await menuState(true);must((await page.snapshot()).includes('跟随系统'),'菜单缺少跟随系统');await picture('fan-night');
    await page.keyboard.press('Escape');await menuState(false);must(await selectedTheme()==='dark','Esc 改动实际主题');
    await page.keyboard.press('ArrowUp');await menuState(true);await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
    await until(()=>config().theme==='system','按键确认跟随系统');await menuState(false);
    await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await until(async()=>await selectedTheme()==='dark','系统切换深色');
    await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});await until(async()=>await selectedTheme()==='light','系统切换浅色');
    await page.cdp('Emulation.setEmulatedMedia',{features:[]});await patch({theme:'light'});
  },
  '窄窗长按松手不切色，点击选择，菜单不越界':async()=>{
    await page.cdp('Emulation.setDeviceMetricsOverride',{width:815,height:575,deviceScaleFactor:1,mobile:false});await openHome();
    const pt=await page.evaluate(()=>{const b=document.querySelector('.islet-appearance').getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]});
    await page.mouse.move(...pt,{label:'定位右下角按钮'});await page.mouse.down({label:'长按主题开关'});
    try {await menuState(true)}finally{await page.mouse.up({label:'松手保留菜单'})}
    await menuState(true);await waitEffect();must(await selectedTheme()==='light','长按后切换了主题');await page.snapshot();
    must(await page.evaluate(()=>[...document.querySelectorAll('[role=menuitemradio]')].every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.top>=0&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})),'主题按钮超出屏幕或无法点选');
    await picture('fan-compact');await page.click(menu+' button:nth-child(2)');await until(()=>config().theme==='dark','菜单选择深色');await menuState(false);
  },
  '海豚开关联动微缩首页，减少动态停用海豚和试色过渡':async()=>{
    await openThemes();await patch({theme:'dark'});await until(async()=>await selectedTheme()==='dark','切换深色');await picture('themes-compact');
    const frames=()=>page.evaluate(()=>document.querySelectorAll('.islet-mirror canvas').length);
    must(await frames()===2,'默认需绘制预览');await toggle('海豚动画');await until(async()=>await frames()===0,'隐藏海豚');
    await toggle('海豚动画');await until(async()=>await frames()===2,'恢复海豚');
    try {
      await page.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await see('新标签页动画已暂停');await page.snapshot();
      must(await frames()===0,'减少动态时仍使用画布');await page.hover(picker+':first-of-type');await see('预览浅色');
      must(await page.evaluate(()=>!document.querySelector('.islet-mirror-sheet').getAnimations({subtree:true}).length),'减少动态仍有过渡');
      await openHome();await page.focus(entry);await page.keyboard.press('ArrowUp');await menuState(true);
      must(await page.evaluate(()=>!document.querySelector('.islet-theme-fan').getAnimations({subtree:true}).length),'减少动态仍有扇形动效');
    }finally{await page.cdp('Emulation.setEmulatedMedia',{features:[]})}
  }
};
await runAll(tests);
