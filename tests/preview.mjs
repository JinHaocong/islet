// 用假账号、假用户目录和真实的后台服务打开界面，供检查和截图。不读写真实的 ~/.islet 和 ~/.claude。
// 运行：node tests/preview.mjs [端口] [流程名]，按 Ctrl+C 结束并清理。流程名以 setup 开头时，用来检查首次设置。
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, daemon } from './fake.mjs';
import { sample } from './sample.mjs';

const port = process.argv[2] ?? '5199';
const { user, proxy, chats, env } = await sample({ fresh: process.argv[3]?.startsWith('setup'), login: `http://127.0.0.1:${port}/newtab?login` });
const service = await daemon(user, env);
const vite = spawn(join(ROOT, 'ui/node_modules/.bin/vite'), ['--port', port, '--strictPort'], { cwd: join(ROOT, 'ui'), env: { ...process.env, ISLET_HOME: user.at('.islet') }, stdio: 'inherit' });
const stop = () => { vite.kill(); service.kill(); proxy.close(); user.remove(); process.exit(); };
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
vite.on('exit', stop);
console.log(JSON.stringify({ home: user.dir, proxy: proxy.port, chats }));
