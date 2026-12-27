// 把稿件用的 lucide 图标转成 Chromium 的 .icon 格式，换掉工具栏和标签栏的图标。运行：node scripts/icons.mjs
// 图标或 Chromium 的文件名变了才需要重新运行，结果由 scripts/patch.sh export 存成补丁。
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SRC = process.env.CHROMIUM_SRC ?? join(homedir(), 'chromium/src');
const LUCIDE = new URL('../ui/node_modules/lucide-react/dist/esm/icons/', import.meta.url);
const VECTOR = 'components/vector_icons/', APP = 'chrome/app/vector_icons/', OMNIBOX = 'components/omnibox/browser/vector_icons/';
/** 稿件图标 → 要换掉的文件。 */
const ICONS = {
  'arrow-left': [VECTOR + 'back_arrow_chrome_refresh_old'], 'arrow-right': [VECTOR + 'forward_arrow_chrome_refresh_old'],
  'refresh-cw': [VECTOR + 'reload_chrome_refresh_old'], house: [APP + 'navigate_home_chrome_refresh_old'],
  x: [APP + 'navigate_stop_chrome_refresh_old', APP + 'close_tab_chrome_refresh_old'], plus: [VECTOR + 'add_old'],
  menu: [APP + 'browser_tools_chrome_refresh_old'], puzzle: [VECTOR + 'extension_chrome_refresh_old'],
  search: [VECTOR + 'search_chrome_refresh_old'], 'lock-keyhole': [VECTOR + 'https_valid_old', OMNIBOX + 'secure_page_info_chrome_refresh_old'],
  info: [VECTOR + 'info_outline_old'],
  bookmark: [OMNIBOX + 'star_chrome_refresh_old'], 'bookmark:filled': [OMNIBOX + 'star_active_chrome_refresh_old'],
};
/** 稿件里直接用 lucide 的三个线宽是 2，其余经过 ConsoleIcon，线宽 1.85。 */
const THICK = ['house', 'puzzle', 'bookmark'];
const COMMANDS = { M: 'MOVE_TO', L: 'LINE_TO', H: 'H_LINE_TO', V: 'V_LINE_TO', C: 'CUBIC_TO', S: 'CUBIC_TO_SHORTHAND', Q: 'QUADRATIC_TO', A: 'ARC_TO', Z: 'CLOSE' };
const COUNTS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7, Z: 0 };

/** 圆弧的两个标志位可能与后面的数字连写，例如 `a1 1 0 01-1 1`。 */
function numbers(text, kind) {
  const found = [];
  while ((text = text.replace(/^[\s,]+/, ''))) {
    const flag = kind === 'A' && [3, 4].includes(found.length % 7);
    const [value] = text.match(flag ? /^[01]/ : /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i);
    found.push(Number(value)); text = text.slice(value.length);
  }
  return found;
}

function path(d) {
  const lines = [];
  for (const [, letter, rest] of d.matchAll(/([a-z])([^a-z]*)/gi)) {
    const kind = letter.toUpperCase(), first = !lines.length, relative = letter !== kind, count = COUNTS[kind], values = numbers(rest, kind);
    if (!count) { lines.push('CLOSE'); continue; }
    if (relative && kind === 'S') throw new Error('Chromium 没有相对的简写曲线');
    for (let i = 0; i < values.length; i += count) {
      // 第一个之后的 M 按直线处理，这是 SVG 的规定。
      const name = kind === 'M' && i > 0 ? 'LINE_TO' : COMMANDS[kind];
      // 每段路径开头的 m 从原点算起，不接着上一段的终点。
      lines.push([(relative && !(first && i === 0) ? 'R_' : '') + name, ...values.slice(i, i + count)].join(', '));
    }
  }
  return lines;
}

function shape([type, attributes]) {
  const value = name => Number(attributes[name] ?? 0);
  if (type === 'path') return path(attributes.d);
  if (type === 'circle') return [`CIRCLE, ${value('cx')}, ${value('cy')}, ${value('r')}`];
  if (type === 'rect') return [`ROUND_RECT, ${value('x')}, ${value('y')}, ${value('width')}, ${value('height')}, ${value('rx')}`];
  throw new Error('没有处理的图形 ' + type);
}

for (const [icon, files] of Object.entries(ICONS)) {
  const [name, filled] = icon.split(':');
  const text = readFileSync(new URL(name + '.mjs', LUCIDE), 'utf8');
  const nodes = new Function('return ' + text.match(/node: (\[[\s\S]*?\n  \])/)[1])();
  const lines = nodes.flatMap(shape);
  const body = ['CANVAS_DIMENSIONS, 24', ...filled ? [...lines, 'NEW_PATH'] : [], `STROKE, ${THICK.includes(name) ? 2 : 1.85}`, ...lines];
  for (const file of files) writeFileSync(join(SRC, file + '.icon'), `// Lucide 图标 ${name}，ISC 许可。由 scripts/icons.mjs 生成。\n\n${body.join(',\n')}\n`);
}
