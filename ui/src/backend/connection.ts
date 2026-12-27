import { browser, type Pipe } from '../browser';
import type { AnswerTo, Reply, Request, ScreenEvent, ScreenInput, Snapshot } from './protocol';

/** 后台说明了原因的失败。`offline` 表示连不上后台。 */
export class BackendError extends Error {
  constructor(readonly reason: string) { super(reason); }
}

/** 每条消息是 4 字节长度加 JSON，与 `crates/islet-core/src/wire.rs` 相同。 */
function encode(message: unknown) {
  const body = new TextEncoder().encode(JSON.stringify(message));
  const frame = new Uint8Array(4 + body.length);
  new DataView(frame.buffer).setUint32(0, body.length);
  frame.set(body, 4);
  return frame;
}

/** 收到的内容可能在任意位置断开，凑齐一条再交出去。以 0 开头的是终端的原始输出，其余是 JSON。 */
function decoder(onMessage: (message: Reply) => void, onOutput: (bytes: Uint8Array) => void) {
  let pending = new Uint8Array(0);
  return (part: Uint8Array) => {
    const joined = new Uint8Array(pending.length + part.length);
    joined.set(pending); joined.set(part, pending.length);
    let start = 0;
    while (joined.length - start >= 4) {
      const end = start + 4 + new DataView(joined.buffer).getUint32(start);
      if (joined.length < end) break;
      const body = joined.subarray(start + 4, end);
      if (body[0] === 0) onOutput(body.slice(1));
      else onMessage(JSON.parse(new TextDecoder().decode(body)) as Reply);
      start = end;
    }
    pending = joined.slice(start);
  };
}

function open(request: Request, onReply: (reply: Reply) => void, onClose: () => void, onOutput: (bytes: Uint8Array) => void = () => {}, signal?: AbortSignal) {
  const pipe = browser.openPipe({
    onOpen: () => { if (!signal?.aborted) pipe.send(encode(request)); },
    onData: decoder(onReply, onOutput), onClose,
  });
  return pipe;
}

/** 每个请求单独一条连接，安装程序之类的长操作不会挡住其他请求。 */
export function ask<R extends Request>(request: R, signal?: AbortSignal): Promise<AnswerTo<R>> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    // 只给可核对的请求设限。超时后关掉该通道，不取消也不重发可能已经成功的操作。
    let timer: number | undefined;
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      finish();
      reject(signal?.reason);
      pipe.close();
    };
    const pipe = open(request, reply => {
      finish();
      if (reply.type === 'failed') reject(new BackendError(reply.reason));
      else resolve(reply as AnswerTo<R>);
      pipe.close();
    }, () => { finish(); reject(new BackendError('offline')); }, undefined, signal);
    signal?.addEventListener('abort', abort, { once: true });
    if (request.op === 'startChat' || request.op === 'checkChat') {
      timer = window.setTimeout(() => {
        finish();
        reject(new BackendError('timeout'));
        pipe.close();
      }, request.op === 'startChat' ? 30_000 : 8_000);
    }
  });
}

const RETRY = [100, 300, 1000, 2000];

/** 持续接收状态。后台重启后自动接上；已收到快照后断开会立即通知，以免沿用旧在线状态。返回停止函数。 */
export function watch(onState: (state: Snapshot) => void, onLost: () => void) {
  let stopped = false, failures = 0, timer = 0, synced = false, pipe: Pipe;
  const start = () => {
    pipe = open({ op: 'watch' }, reply => {
      if (reply.type !== 'state' || stopped) return;
      failures = 0; synced = true;
      onState(reply.state);
    }, () => {
      if (stopped) return;
      if (++failures === RETRY.length || synced) onLost();
      synced = false;
      timer = window.setTimeout(start, RETRY[Math.min(failures, RETRY.length) - 1]);
    });
  };
  start();
  return () => { stopped = true; clearTimeout(timer); pipe.close(); };
}

/** 等后台重新启动。提示里写着“已自动恢复”，所以要确认它真的能答复。 */
export async function whenBack(signal: AbortSignal) {
  for (let failures = 0; !signal.aborted; failures++) {
    try { await ask({ op: 'sessions' }, AbortSignal.any([signal, AbortSignal.timeout(5000)])); return; }
    catch { await new Promise(done => setTimeout(done, RETRY[Math.min(failures, RETRY.length - 1)])); }
  }
}

/** 登录 Claude。登录页准备好时调用 `onPage`，登录完成后才返回。 */
export function signIn(onPage: (url: string) => void) {
  return new Promise<void>((resolve, reject) => {
    const pipe = open({ op: 'signIn', open: false }, reply => {
      if (reply.type === 'signInPage') return onPage(reply.url);
      if (reply.type === 'done') resolve();
      else reject(new BackendError(reply.type === 'failed' ? reply.reason : 'sign-in'));
      pipe.close();
    }, () => reject(new BackendError('offline')));
  });
}

interface ScreenHandlers {
  onOutput: (bytes: Uint8Array) => void;
  onEvent: (event: ScreenEvent) => void;
  /** 会话还没结束，连接就断了，说明后台服务意外退出。 */
  onLost: () => void;
}
export interface Attachment { send: (input: ScreenInput) => void; close: () => void }

/** 连到一个已经打开的会话，先收到之前的画面，再收到新的。 */
export function attach(chat: string, { onOutput, onEvent, onLost }: ScreenHandlers): Attachment {
  let over = false, ready = false;
  const waiting: ScreenInput[] = [];
  const pipe = open({ op: 'attach', chat }, reply => {
    if (over) return;
    if (reply.type === 'reset') { ready = true; for (const input of waiting.splice(0)) pipe.send(encode(input)); }
    if (reply.type === 'ended' || reply.type === 'failed') { over = true; pipe.close(); }
    if (reply.type === 'failed') onEvent({ type: 'ended', code: 0 });
    else onEvent(reply as ScreenEvent);
  }, () => { if (!over) { over = true; onLost(); } }, bytes => { if (!over) onOutput(bytes); });
  return {
    send: input => { if (over) return; if (ready) pipe.send(encode(input)); else waiting.push(input); },
    close: () => { over = true; pipe.close(); },
  };
}
