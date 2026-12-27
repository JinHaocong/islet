// 与原生 Connection 的单次写入、islet-core 的最大帧长一致。另限帧数，避免大量极短按键积压。
const chunkSize = 128 * 1024, maxBytes = 16 * 1024 * 1024 + 4, maxFrames = 4096;

/** 只转换即将写入的分片。写入失败时断开整条通道，不能在半帧后继续写下一条。 */
export function pipeWriter(write: (bytes: number[]) => Promise<{ accepted: boolean }>, disconnected: () => void) {
  const queue: Uint8Array[] = [];
  let stopped = false, remaining = 0;
  function stop() {
    stopped = true;
    queue.length = 0;
    remaining = 0;
  }
  function fail() {
    if (stopped) return;
    stop();
    disconnected();
  }
  async function drain() {
    try {
      while (!stopped && queue.length) {
        const frame = queue[0];
        for (let offset = 0; offset < frame.length; offset += chunkSize) {
          const reply = await write(Array.from(frame.subarray(offset, offset + chunkSize)));
          if (stopped) return;
          if (!reply.accepted) return fail();
        }
        remaining -= frame.length;
        queue.shift();
      }
    } catch { fail(); }
  }
  function send(bytes: Uint8Array) {
    if (stopped || !bytes.byteLength) return;
    if (queue.length >= maxFrames || remaining + bytes.byteLength > maxBytes) return fail();
    remaining += bytes.byteLength;
    if (queue.push(bytes) === 1) void drain();
  }
  return { send, stop };
}
