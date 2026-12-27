// 通过开发通道与真实后台通信，端口和连接结果均由本机测试服务提供。不会转发数据。
const field = 'input[aria-label="端口"]', testButton = '.islet-test-button';
const captureField = async name => {
  if (!'{{SHOTS}}') return;
  await page.evaluate(async () => {
    const animation = document.querySelector('.islet-field-target > svg path')?.getAnimations()[0];
    if (animation) {
      animation.pause(); animation.currentTime = 920;
      await animation.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }
  });
  console.log('截图', await page.screenshot({ path: '{{SHOTS}}/' + name + '.png' }));
};
const pinpoint = async (section, id, label) => {
  await visit('settings/' + section + '?focus=' + id);
  await page.waitForFunction(name => document.activeElement?.getAttribute('aria-label') === name && !location.search, label);
  const tree = await page.snapshot();
  must(tree.includes(label), '未找到定位控件 ' + label);
};
const tests = {
  '定向入口只圈出目标项，自动全选端口，普通重开不抢焦点': async () => {
    await pinpoint('network', 'port', '端口');
    must(await page.evaluate(() => {
      const el = document.activeElement;
      return el.selectionStart === 0 && el.selectionEnd === el.value.length && !!el.parentElement.querySelector('path');
    }), '没有选中整个端口或标出目标');
    await captureField('target-port');
    await page.fill(field, '70000'); await see('请先修正端口');
    must(await page.evaluate(() => !document.querySelector('.islet-field-target path') && document.querySelector('.islet-test-button').disabled), '编辑后未清除标记或错误输入能测试');
    await visit('settings/network'); await see('连接状态');
    must(await page.evaluate(() => !document.querySelector('.islet-field-target') && document.activeElement.tagName !== 'INPUT'), '普通设置不该自动选中');
  },
  '时区与语言能精确区分，窄窗口和减少动态时照常聚焦': async () => {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 815, height: 575, deviceScaleFactor: 1, mobile: false });
    await pinpoint('locale', 'timezone', '时区'); await captureField('target-zone');
    await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      await pinpoint('locale', 'language', '语言');
      must(await page.evaluate(() => {
        const bounds = document.activeElement.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight &&
          getComputedStyle(document.querySelector('.islet-field-target > svg')).display === 'none';
      }), '焦点在屏幕外或动效未关闭');
    } finally { await page.cdp('Emulation.setEmulatedMedia', { features: [] }); }
  },
  '按回车只测一次，计时、停止、编辑和切换协议会关闭旧通道': async () => {
    const requests = [];
    const local = createServer(socket => socket.on('error', () => {}).once('data', () => { requests.push(socket); }));
    await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
    const port = local.address().port;
    const back = async n => until(() => requests[n - 1]?.destroyed, '测试代理断开第 ' + n + ' 条连接', 3500);
    try {
      await pinpoint('network', 'port', '端口');
      await page.fill(field, String(port)); await page.press(field, 'Enter');
      await see('正在检查 HTTP · ' + port); await page.press(field, 'Enter');
      await see('00:01'); await page.snapshot();
      must(requests.length === 1 && config().proxy.port === port, '新值尚未保存或测试被重复发送');
      await captureField('target-running');
      await page.keyboard.press('Escape'); await see('测试已停止'); await back(1);
      await page.snapshot(); await page.click(testButton); await until(() => requests.length === 2, '第二次测试');
      await page.snapshot(); await page.click(testButton); await see('已停止'); await back(2);
      await page.click(testButton); await until(() => requests.length === 3, '第三次测试');
      await page.fill(field, '0'); await see('请先修正端口'); await back(3);
      await page.fill(field, String(port)); await page.press(field, 'Enter'); await until(() => requests.length === 4, '第四次测试');
      await choose('代理类型', 'socks5'); await back(4); await gone('测试中'); await gone('正在检查 HTTP');
      await until(() => config().proxy.kind === 'socks5', '切换为 SOCKS5');
      await choose('代理类型', 'http'); await page.fill(field, String(PROXY)); await page.click(testButton);
      await see(`HTTP · 端口 ${PROXY} 可以使用`);
      must(await page.evaluate(() => document.querySelector('.islet-probe').dataset.state === 'success'), '状态行未就地更新');
      await choose('代理类型', 'socks5'); await see('未测试'); await gone(`HTTP · 端口 ${PROXY} 可以使用`);
      await choose('代理类型', 'http'); await until(() => config().proxy.kind === 'http', '保存 HTTP 协议');
      await page.fill(field, '0'); await gone(`HTTP · 端口 ${PROXY} 可以使用`);
    } finally {
      await patch({ proxy: { port: PROXY, kind: 'http' } });
      for (const socket of requests) socket.destroy();
      local.close();
    }
  },
};
await runAll(tests);
