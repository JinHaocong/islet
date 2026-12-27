// 英文界面不能漏字：界面代码里每一段中文都要有英文，占位符要一致，也不能留下已经不用的。运行：node --test tests/english.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './fake.mjs';

const ts = createRequire(join(ROOT, 'ui/package.json'))('typescript'), SRC = join(ROOT, 'ui/src');
const parse = path => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const chinese = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u, holes = text => (text.match(/\{\w+\}/g) ?? []).sort().join();
/** 只在开发时出现，或是中文日期的排版规则。 */
const SKIP = new Set(['文件夹的完整路径（只在开发时出现）', '月 ']);

/** 代码里全部的中文，正则和注释除外。 */
function used() {
  const found = new Map();
  for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || path.endsWith('/english.ts') || path.endsWith('nfc/utils/constants.ts')) continue;
    const visit = node => {
      const text = ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) ? node.text : undefined;
      if (text && chinese.test(text) && !SKIP.has(text)) found.set(text, path.slice(SRC.length + 1));
      ts.forEachChild(node, visit);
    };
    visit(parse(path));
  }
  return found;
}

test('每一段中文都有英文', () => {
  const table = new Map();
  const visit = node => { if (ts.isPropertyAssignment(node)) table.set(node.name.text, node.initializer.text); ts.forEachChild(node, visit); };
  visit(parse(join(SRC, 'english.ts')));
  const texts = used();
  const missing = [...texts].filter(([text]) => !table.has(text)).map(([text, path]) => `${path}：${text}`);
  assert.deepEqual(missing, [], '没有英文');
  assert.deepEqual([...table.keys()].filter(text => !texts.has(text)), [], '已经不用');
  assert.deepEqual([...table].filter(([text, english]) => holes(text) !== holes(english) || chinese.test(english)).map(([text]) => text), [], '占位符不一致或留有中文');
});
