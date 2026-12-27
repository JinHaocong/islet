import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { WebSocketServer } from 'ws';

/**
 * 只在开发时使用：把页面的 WebSocket 接到后台服务的套接字，原样转发，不解析内容。
 * 正式版由 Islet 的 C++ 部分做同样的事。
 */
export function bridge(): Plugin {
  const socketPath = join(process.env.ISLET_HOME ?? join(homedir(), '.islet'), 'run/isletd.sock');
  return {
    name: 'islet-bridge',
    apply: 'serve',
    configureServer(server) {
      const sockets = new WebSocketServer({ noServer: true });
      server.httpServer?.on('upgrade', (request, socket, head) => {
        if (request.url !== '/islet-bridge') return;
        // 其他网站也能向本机端口发起 WebSocket，所以只接受开发页面自己。
        if (request.headers.origin !== `http://${request.headers.host}`) return void socket.destroy();
        sockets.handleUpgrade(request, socket, head, page => {
          const daemon = connect(socketPath);
          daemon.on('data', part => page.send(part)).on('close', () => page.close()).on('error', () => page.close());
          page.on('message', part => daemon.write(part as Buffer));
          page.on('close', () => daemon.destroy());
        });
      });
    },
  };
}
