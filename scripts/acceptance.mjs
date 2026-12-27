// 从 PRD 场景生成逐条验收表。已填写的结果按编号保留，PRD 里没有的编号会报错。
import { readFile, writeFile } from 'node:fs/promises';
import scenes from '../design/v7/draft/prd-scenes.mjs';

const file = new URL('../docs/acceptance.md', import.meta.url);
// 保留 V7 原稿，以下验收口径按后续确认的行为更新。
const confirmed = new Map([
  ['isolation.图', '隔离与隐私页列出主机别名、可读型号、受限硬件标识和命令兼容性提示。'],
  ['isolation.规1', 'Claude 主进程允许查询电脑与 CPU 型号，限制真实主机名、序列号、硬件 UUID 和网卡枚举，环境变量按允许列表传入。'],
  ['isolation.规5', 'HOSTNAME 使用首次启动时随机选取的英文名，旧版别名沿用到手动确认更换。系统接口仍受限，不生成虚构的硬件序列号或 UUID。'],
  ['isolation.异1', '开启命令设备隐藏时提示 npm、pnpm 和 Xcode 等可能失败，默认关闭。'],
  ['newtab.图', '新标签页对照 V8 的 newtab 与 dark-newtab，核对主题切换、快捷入口和最近会话。'],
  ['claude-new.图', '新建会话对照 V8 的 claude-new，核对项目、权限、输入和历史列表。'],
  ['claude-ask.图', '审批对照 V8 的 claude-ask，两侧栏跟随主题，中央保留深色原生终端。'],
  ['env.图', '当前环境对照 V8 的 env，核对状态、设置入口和重新检查。'],
  ['set-network.图', '网络设置对照 V8 的 set-network，核对端口、状态和连接方式。'],
  ['web.规2', '时区、语言和显卡隐藏设置立即生效，提示刷新网页查看变化。'],
  ['set-locale.验1', '网页可立即读取新设置，刷新后显示更新。Claude 会话重新打开后生效。'],
  ['set-terminal.验1', '打开后，在 macOS 系统终端和 Ghostty 中都能运行 islet-claude。'],
  ['term-run.图', '在系统终端中保留 Claude Code 原生界面，沿用终端的窗口、字体和配色。'],
]);
/** 每个场景在哪个阶段完成最终验收，对应 docs/plan.md。 */
const STAGE = { setup: '5', newtab: '5', web: '5', env: '5', menu: '5', offline: '5', claude: '4', quit: '5', set: '4', term: '3', isolation: '4' };
const stageOf = key => key.startsWith('set-terminal') ? '3' : key === 'set-orca' ? '3' : key === 'set-update' ? '6' : STAGE[key.split('-')[0]];
const done = new Map();
const old = await readFile(file, 'utf8').catch(() => '');
for (const line of old.split('\n')) {
  const cells = line.split(' | ').map(cell => cell.replace(/^\| | \|$/g, ''));
  if (/^[\w-]+\.[规异验图]\d*$/.test(cells[0]) && cells.length === 5) done.set(cells[0], [cells[3], cells[4]]);
}
let count = 0;
const out = ['# PRD 逐条验收表', '', '由 `node scripts/acceptance.mjs` 从 `design/v7/draft/prd-scenes.mjs` 生成。六张确认稿的视觉基准见 [V8](../design/v8/REVIEW.md)。结果填“通过”“未通过”或“待做”，依据写测试名、截图或命令。没有依据不能写通过。', ''];
for (const [group, items] of scenes) {
  out.push(`## ${group}`, '', '| 编号 | 要求 | 阶段 | 结果 | 依据 |', '| --- | --- | --- | --- | --- |');
  for (const [key, name, , rules = [], errors = [], checks = []] of items) {
    const rows = [[`${key}.图`, `${name}：画面与 \`frames/${key}.png\` 一致`]];
    for (const [mark, list] of [['规', rules], ['异', errors], ['验', checks]]) list.forEach((text, i) => rows.push([`${key}.${mark}${i + 1}`, text]));
    for (const [id, text] of rows) {
      const [result, proof] = done.get(id) ?? ['待做', '-'];
      out.push(`| ${id} | ${confirmed.get(id) ?? text} | ${stageOf(key)} | ${result} | ${proof} |`);
      done.delete(id); count++;
    }
  }
  out.push('');
}
if (done.size) throw new Error('PRD 中已没有这些编号：' + [...done.keys()].join('、'));
await writeFile(file, out.join('\n'));
console.log(count, '条');
