// 一份与稿件相同的演示资料：假账号、假用户目录、假代理和五个聊天。页面检查和真实窗口检查共用，不读写真实的 ~/.islet 和 ~/.claude。
import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_VERSION, home, upstream } from './fake.mjs';

/** `fresh` 表示还没有任何设置和登录，用来检查首次设置。`login` 是假登录程序打开的地址，`config` 覆盖默认设置。 */
export async function sample({ fresh = false, login: loginPage = 'about:blank', config = {} } = {}) {
  const proxy = await upstream({ open: true });
  const user = home({ proxy: { kind: 'http', port: proxy.port }, timezone: 'America/Los_Angeles', language: 'en-US', theme: 'light', ...config });
  const script = (name, text) => { writeFileSync(user.at(name), text); chmodSync(user.at(name), 0o755); return user.at(name); };

  const projects = ['my-blog', 'shop-web', 'api-server'].map(name => user.at('MyProject', name));
  for (const folder of projects) mkdirSync(folder, { recursive: true });
  /** 写一段最短的聊天记录，格式与 Claude Code 保存的相同，能真的接着聊。 */
  function chat(project, title, ask, answer, ago, permissionMode = 'default') {
    const cwd = user.at('MyProject', project), sessionId = randomUUID(), first = randomUUID(), at = new Date(Date.now() - ago);
    const common = { cwd, sessionId, version: TEST_VERSION, gitBranch: 'main', isSidechain: false, userType: 'external', timestamp: at.toISOString() };
    const lines = [
      { ...common, type: 'user', uuid: first, parentUuid: null, permissionMode, message: { role: 'user', content: ask } },
      { ...common, type: 'assistant', uuid: randomUUID(), parentUuid: first, message: { id: 'before', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: answer }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'ai-title', aiTitle: title, sessionId },
    ];
    const folder = user.at('.claude/projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')), file = join(folder, `${sessionId}.jsonl`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, lines.map(line => JSON.stringify(line) + '\n').join('')); utimesSync(file, at, at);
    return sessionId;
  }
  const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
  const chats = {
    page: chat('my-blog', '修复文章列表分页', '文章列表翻到第二页时内容重复，修一下', '问题在 src/api/posts.ts。页码从 1 开始，这里却按从 0 开始计算。', 0),
    dark: chat('my-blog', '给首页加暗色模式', '给首页加暗色模式', '已经加好，跟随系统切换。', DAY, 'acceptEdits'),
    vite: chat('shop-web', '升级构建工具', '把构建工具升到最新', '已升级，构建通过。', 12 * MINUTE),
    cart: chat('shop-web', '购物车金额算错', '购物车金额算错了', '小数精度问题，已经修好。', 3 * DAY),
    test: chat('api-server', '补订单接口的测试', '补订单接口的测试', '先列一个计划。', 8 * DAY, 'plan'),
  };

  mkdirSync(user.at('.islet/claude'), { recursive: true });
  writeFileSync(user.at('account.json'), JSON.stringify({
    hasCompletedOnboarding: true, theme: 'auto', oauthAccount: { accountUuid: 'x' }, customApiKeyResponses: { approved: ['sk-test'], rejected: [] },
    projects: Object.fromEntries([...projects, user.at('project')].map(folder => [folder, { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }])),
  }));
  if (fresh) rmSync(user.at('.islet'), { recursive: true });
  else copyFileSync(user.at('account.json'), user.at('.islet/claude/.claude.json'));
  writeFileSync(user.at('.claude/settings.json'), '{}');
  writeFileSync(user.at('.zshrc'), 'export PATH="$HOME/.local/bin:$PATH"\n');
  const open = script('bin/open', `#!/bin/sh\necho "$@" >> ${user.at('opened')}\n`);
  // 假的登录程序：打开登录页，出现 allow 文件后算登录完成，出现 deny 算没有完成。
  const login = script('bin/login', `#!/bin/sh
rm -f "$HOME/allow" "$HOME/deny"
"$BROWSER" "${loginPage}" || exit 1
while [ ! -e "$HOME/allow" ] && [ ! -e "$HOME/deny" ]; do sleep 0.05; done
[ -e "$HOME/deny" ] && exit 1
cp "$HOME/account.json" "$CLAUDE_CONFIG_DIR/.claude.json"
`);
  return { user, proxy, chats, env: { ISLET_TEST_OPEN: open, ISLET_TEST_LOGIN: login } };
}
