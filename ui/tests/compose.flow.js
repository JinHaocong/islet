// 真实新建页与本机后台。仅对指定的第一条请求断开开发通道，不触碰其他连接或系统剪贴板。
const { utimesSync, statSync } = await import('node:fs');
const words = '给文章加分类\n保留现有接口';
const editor = '.islet-ask textarea';
const compose = async () => { await visit('newtab/claude'); await see('最近的会话'); await page.snapshot(); };
const folder = () => page.evaluate(() => document.querySelector('select[aria-label="项目"]').value);
const content = () => page.evaluate(() => document.querySelector('.islet-ask textarea').value);
const shot = async name => { if ('{{SHOTS}}') await page.screenshot({ path: '{{SHOTS}}/' + name + '.png' }); };
const interrupt = how => page.evaluate(how => {
  const api = window.isletBrowser, open = api.openPipe;
  window.launches = [];
  api.openPipe = events => {
    let dropReply = false;
    const pipe = open({ ...events, onData: bytes => dropReply ? pipe.close() : events.onData(bytes) });
    return { ...pipe, send: bytes => {
      const data = JSON.parse(new TextDecoder().decode(bytes.subarray(4)));
      if (data.op === 'startChat') {
        window.launches.push(data.requestId);
        if (window.launches.length === 1) {
          if (how === 'before') { pipe.close(); return; }
          dropReply = true;
        }
      }
      pipe.send(bytes);
    } };
  };
}, how);
const tests = {
  '输入期间最近项目变化，目录与实际创建位置不变': async () => {
    await compose(); await page.fill(editor, '给文章加分类');
    const blog = at('MyProject/my-blog'), shop = at('MyProject/shop-web');
    const file = at('.claude/projects/' + shop.replace(/[^a-zA-Z0-9]/g, '-') + '/' + CHATS.vite + '.jsonl');
    const before = statSync(file);
    must(await folder() === blog, '初始目录');
    try {
      const now = new Date(Date.now() + 5000); utimesSync(file, now, now);
      await until(() => page.evaluate(() => document.querySelector('.islet-recent strong').textContent === '升级构建工具'), '列表更新');
      must(await folder() === blog && await content() === '给文章加分类', '目录或输入被改变');
      await shot('folder');
      await click('.islet-modes button', '网页'); await click('.islet-modes button', 'Claude');
      must(await folder() === blog, '切回后目录被改变');
      await click('button', '开始会话'); await show('FAKE_REPLY'); await see('~/MyProject/my-blog');
    } finally { utimesSync(file, before.atime, before.mtime); }
  },
  '输入法与多行，图片预览、移除、大小限制，网页搜索先确认': async () => {
    await compose(); await page.fill(editor, '输入中');
    await page.evaluate(() => document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
    await page.press(editor, 'Shift+Enter'); must((await content()).includes('\n'), '未换行');
    await page.press(editor, 'Enter'); must((await content()).split('\n').length === 3, '多行回车误提交');
    await page.fill(editor, '一\n二\n三\n四\n五\n六');
    must(await page.evaluate(() => { const el = document.querySelector('.islet-ask textarea'); return el.clientHeight === 130 && el.scrollHeight > el.clientHeight; }), '五行后未滚动');
    await page.fill(editor, words);
    const files = [ROOT + '/chromium/files/chrome/app/theme/chromium/product_logo_128.png', ROOT + '/ui/src/assets/island.png'];
    await page.setInputFiles('.islet-ask input[type=file]', files); await see('已压缩');
    await page.snapshot(); await click('.islet-preview'); await page.waitForSelector('.islet-lightbox[open]'); await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    await page.evaluate(() => document.querySelector('.islet-files li button:last-child').click());
    await page.setInputFiles('.islet-ask input[type=file]', files[0]); await see('product_logo_128.png');
    await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }));
      document.querySelector('.islet-ask textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    await see('总大小不能超过'); await click('.islet-file-hint button'); await shot('multi');
    await click('.islet-modes button', '网页'); await see('文字来自 Claude 草稿');
    await page.press('.islet-web-row input', 'Enter'); await see('仍要搜索');
    must(await page.evaluate(() => document.activeElement.textContent === '回到 Claude' && !document.querySelector('.islet-files')), '默认焦点或附件隔离');
    await shot('guard'); await page.keyboard.press('Enter'); await see('已压缩');
    must(await content() === words, '原文换行丢失');
    await click('.islet-modes button', '网页'); await click('button', '清空搜索'); await gone('文字来自 Claude 草稿');
    await page.fill('.islet-web-row input', '查询'); await click('.islet-modes button', 'Claude');
    must(await content() === words, '网页查询覆盖草稿');
  },
  '创建后回执丢失，连续提交只启动一次，核对后回原会话': async () => {
    await compose(); await interrupt('after'); await page.fill(editor, words);
    await page.press(editor, 'Meta+Enter'); await see('核对会话');
    await page.evaluate(() => document.querySelector('.islet-ask').requestSubmit());
    must((await content()) === words, '断线丢失原稿');
    await click('button', '核对会话'); await see('已找到刚才的会话'); await shot('found');
    await click('button', '打开会话'); await show('FAKE_REPLY');
    must(await page.evaluate(() => window.launches.length === 1), '重复发送了创建请求');
  },
  '损坏回执保持未知，可取回内存原稿，不能自动重发': async () => {
    await compose(); await interrupt('before'); await page.fill(editor, words);
    await page.setInputFiles('.islet-ask input[type=file]', ROOT + '/chromium/files/chrome/app/theme/chromium/product_logo_128.png');
    await page.waitForSelector('.islet-preview'); await click('button', '开始会话'); await see('核对会话');
    const id = await page.evaluate(() => window.launches[0]);
    mkdirSync(at('.islet/receipts'), { recursive: true }); writeFileSync(at('.islet/receipts/' + id), 'incomplete');
    await click('button', '核对会话'); await see('没有可确认的创建记录');
    await click('button', '再次核对'); await see('取回草稿');
    must(await page.evaluate(() => document.querySelector('textarea').readOnly && document.querySelector('button[type=submit]').disabled), '结果不明时允许直接发送');
    await click('button', '取回草稿'); await gone('再次核对');
    must((await content()) === words && await page.evaluate(() => document.querySelector('.islet-preview') && document.activeElement.matches('textarea') && window.launches.length === 1), '取回时丢失附件、焦点或重复发送');
    await click('.islet-modes button', '网页'); await see('文字来自 Claude 草稿');
  },
  '发送前断开，只有明确未创建后才允许重试并使用新编号': async () => {
    await compose(); await interrupt('before'); await page.fill(editor, words); await click('button', '开始会话'); await see('核对会话');
    must(await page.evaluate(() => document.querySelector('button[type=submit]').disabled), '结果不明时仍能发送');
    await click('button', '核对会话'); await see('本机已确认没有创建会话'); await click('button', '重试'); await show('FAKE_REPLY');
    must(await page.evaluate(() => new Set(window.launches).size === 2), '未更换请求编号');
  },
};
await runAll(tests);
