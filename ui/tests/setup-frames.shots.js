// 首次设置四步的截图，文件名与 design/v7/frames 相同。
const next = steps => async () => { for (let i = 0; i < steps; i++) { await until(async () => await disabled('下一步') === false || await disabled('先跳过') === false, '能点下一步'); await page.evaluate(() => [...document.querySelectorAll('button')].find(item => ['下一步', '先跳过'].includes(item.textContent.trim())).click()); } };
const shot = (name, steps) => capture('newtab', `{{SHOTS}}/${name}.png`, steps === 3 ? async () => { await next(3)(); await until(async () => await disabled('开始使用') === false, '检查通过'); } : next(steps));
await runAll({ '首次设置': async () => {
  await visit('newtab'); await patch({ proxy: { port: 9 } }); await see('连不上这个端口'); await shot('setup-port-error', 0);
  await patch({ proxy: { port: PROXY } }); await see('已连接'); await shot('setup-port', 0); await shot('setup-locale', 1); await shot('setup-login', 2);
  mkdirSync(at('.islet/claude'), { recursive: true }); writeFileSync(at('.islet/claude/.claude.json'), readFileSync(at('account.json'), 'utf8')); await shot('setup-check', 3);
} });
