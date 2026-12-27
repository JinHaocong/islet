// 在本机假接口与临时项目里核对最终发送的字节，不改动用户图片或系统剪贴板。
const editor = '.islet-compose textarea', preview = '.islet-preview', picker = '.islet-compose input[type=file]';
const compose = async () => {
  await visit('newtab/claude'); await see('最近的会话');
  must((await page.snapshot()).includes('添加图片'), '没有附件入口');
  await page.fill(editor, '看看箭头指向的地方。');
};
const openPhoto = async () => {
  await page.waitForSelector(preview); await page.snapshot(); await page.click(preview);
  await page.waitForSelector('.iv-stage'); await page.snapshot();
  await page.waitForFunction(() => !document.querySelector('dialog[open]').getAnimations().some(a => a.playState === 'running'));
};
const draw = async tool => {
  await page.click(`button[data-tool="${tool}"]`);
  const { x, y, width, height } = await page.evaluate(() => document.querySelector('.iv-photo').getBoundingClientRect().toJSON());
  await page.mouse.move(x + width * .23, y + height * .2, { label: '定位起笔位置' });
  await page.mouse.down({ label: '开始绘制标注' });
  try { await page.mouse.move(x + width * .68, y + height * .7, { label: '拖向目标区域' }); }
  finally { await page.mouse.up({ label: '结束当前笔迹' }); }
  await page.waitForSelector('.iv-apply:enabled');
};
const applyCopy = async () => {
  await page.click('.iv-apply'); await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.waitForSelector('.islet-revert-image');
};
const url = () => page.evaluate(() => document.querySelector('.islet-preview img').src);
const size = data => Buffer.from(data.split(',')[1], 'base64').length;
const shot = async name => {
  if (!'{{SHOTS}}') return;
  await page.waitForFunction(() => !document.querySelector('.islet-copy-notice').getAnimations().length);
  await page.screenshot({ path: '{{SHOTS}}/' + name + '.png' });
};
await runAll({
  '大图重开增删笔迹不损失画质，恢复后附件逐字节相同': async () => {
    await compose();
    const sample = readFileSync(ROOT + '/design/v8/frames/newtab.png'), path = at('首页.png');
    writeFileSync(path, sample);
    await page.setInputFiles(picker, path); await see('已压缩');
    const original = await url();
    await openPhoto(); await draw('circle'); await applyCopy();
    const first = await url();
    must(first !== original && size(first) <= 256 * 1024, '副本缺失或超限');
    must(readFileSync(path).equals(sample), '改动了本地文件');
    await shot('markup-copy');
    // 导入后文件被替换也不能改变这次任务的图片。
    writeFileSync(path, '已替换');
    await openPhoto(); await draw('arrow'); await applyCopy();
    must((await url()) !== first, '重新编辑没有更新副本');
    await openPhoto(); await page.click('.iv-undo'); await applyCopy();
    must(await url() === first, '撤销后发生重复压缩或笔迹叠加');
    await page.evaluate(bytes => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(8 * 1024 * 1024 - bytes + 1)], '超限.png', { type: 'image/png' }));
      document.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    }, sample.length);
    await see('总大小不能超过'); await page.snapshot(); await page.click('.islet-revert-image');
    await page.waitForFunction(() => !document.querySelector('.islet-copy-notice'));
    must(await url() === original, '恢复后原图字节不同');
    must(await page.evaluate(() => document.activeElement.classList.contains('islet-preview')), '恢复后没有回到对应附件');
    await openPhoto();
    must(await page.evaluate(() => !document.querySelector('.iv-marks g')), '恢复后仍有笔迹');
    await page.keyboard.press('Escape');
  },
  '编码失败保留笔迹，重试只生成并发送一个有圈注的副本': async () => {
    await compose();
    await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 380;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#ecf2ff'; ctx.fillRect(10, 10, 620, 360);
      const file = new File([await new Promise(resolve => c.toBlob(resolve))], '透明图.png', { type: 'image/png' });
      const data = new DataTransfer(); data.items.add(file);
      document.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
    await openPhoto(); const original = await url(); await draw('arrow');
    await page.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob;
      window.encodes = 0;
      HTMLCanvasElement.prototype.toBlob = function(callback) {
        window.encodes++;
        window.release = () => { HTMLCanvasElement.prototype.toBlob = encode; callback(null); };
      };
      const save = document.querySelector('.iv-apply'); save.click(); save.click();
    });
    await page.waitForFunction(() => !!window.release);
    must(await page.evaluate(() => window.encodes === 1 && document.querySelector('.iv-apply').disabled &&
      document.querySelector('.islet-compose button[type=submit]').disabled), '合成时未加锁');
    await page.evaluate(() => window.release()); await page.waitForSelector('.iv-error');
    must(await url() === original && await page.evaluate(() => !!document.querySelector('.iv-marks g')), '出错后原图或笔迹丢失');
    await applyCopy();
    const result = await page.evaluate(async () => {
      const img = document.querySelector('.islet-preview img'); await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
      let marked = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 220 && pixels[i+1] < 130 && pixels[i+2] < 90) marked++;
      // 只读新建请求，仍由真实后台发送到临时测试代理。
      const api = window.isletBrowser, open = api.openPipe;
      window.sent = [];
      api.openPipe = events => {
        const pipe = open(events);
        return { ...pipe, send: bytes => {
          const msg = JSON.parse(new TextDecoder().decode(bytes.subarray(4)));
          if (msg.op === 'startChat') window.sent.push(msg.images);
          pipe.send(bytes);
        } };
      };
      return { marked, alpha: pixels[3], copy: img.src };
    });
    must(result.alpha === 0 && result.marked > 100, '透明度或实际橘红像素缺失');
    await click('button', '开始会话'); await show('FAKE_REPLY');
    const sent = await page.evaluate(() => window.sent);
    must(sent.length === 1 && sent[0].length === 1 && Object.keys(sent[0][0]).sort().join() === 'data,kind' &&
      'data:image/' + sent[0][0].kind + ';base64,' + sent[0][0].data === result.copy, '发送了多余数据或错误的图片');
  },
  '动态 GIF 只预览、单帧 GIF 可标注，超限动图拒绝添加': async () => {
    await compose();
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
    const loop = Buffer.concat([gif.subarray(0, -1), gif.subarray(19)]);
    writeFileSync(at('动态.gif'), loop); writeFileSync(at('静态.gif'), gif);
    writeFileSync(at('大动图.gif'), Buffer.concat([loop, Buffer.alloc(256 * 1024)]));
    await page.setInputFiles(picker, at('大动图.gif')); await see('动图超过');
    await page.setInputFiles(picker, at('动态.gif')); await openPhoto(); await see('动图仅可预览');
    must(await page.evaluate(() => document.querySelector('[data-tool=circle]').disabled && !document.querySelector('.iv-apply')), '动图能被转换成静态图');
    must(await url() === 'data:image/gif;base64,' + loop.toString('base64'), '动图字节不完整');
    await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    await click('.islet-files li button:last-child');
    await page.waitForFunction(() => !document.querySelector('.islet-preview') && !!document.querySelector('.islet-compose'));
    await page.setInputFiles(picker, at('静态.gif')); await openPhoto();
    must(await page.evaluate(() => !document.querySelector('[data-tool=circle]').disabled), '单帧 GIF 误判为动图');
    await page.keyboard.press('Escape');
  },
});
