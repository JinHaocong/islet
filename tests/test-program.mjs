// 仅用于测试。可以独立指定已核验的版本，避免把日常 CLI 当作项目依赖。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TEST_VERSION = readFileSync(new URL('claude-version', import.meta.url), 'utf8').trim();
const official = 'anchor apple generic and identifier "com.anthropic.claude-code" and certificate leaf[subject.OU] = "Q6L2SF6YDW"';
let verified;
export function testClaude() {
  if (verified) return verified;
  const source = process.env.ISLET_TEST_CLAUDE ?? join(homedir(), '.islet', 'versions', TEST_VERSION, 'claude');
  const dir = mkdtempSync('/private/tmp/islet-version.');
  try {
    if (!isAbsolute(source) || !/^\d+\.\d+\.\d+$/.test(TEST_VERSION)) throw Error();
    const path = realpathSync(source);
    const options = { cwd: dir, env: { HOME: dir, PATH: '/usr/bin:/bin', CLAUDE_CONFIG_DIR: join(dir, 'config'),
      DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }, stdio: ['ignore','pipe','pipe'], encoding: 'utf8', timeout: 15000 };
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', `-R=${official}`, path], options);
    const version = execFileSync(path, ['--version'], options).trim().split(/\s+/)[0];
    if (version !== TEST_VERSION) throw Error();
    verified = path;
    return verified;
  } catch {
    throw Error(`需要签名有效的 Claude Code ${TEST_VERSION}。请用 ISLET_TEST_CLAUDE 指定该版本的绝对路径。`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  testClaude();
  console.log(`测试程序 ${TEST_VERSION} 版本和官方签名检查通过`);
}
