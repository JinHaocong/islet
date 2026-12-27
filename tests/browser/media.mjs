// 视频能不能真的放出来（看解码出的画面和声音，不只看浏览器说支持）。运行：node tests/browser/media.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { launch } from './chromium.mjs';

const dir = mkdtempSync('/private/tmp/islet-media.');
const clips = { 'h264.mp4': ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'], 'hevc.mp4': ['-c:v', 'hevc_videotoolbox', '-tag:v', 'hvc1', '-c:a', 'aac'], 'vp9.webm': ['-c:v', 'libvpx-vp9', '-b:v', '200k', '-deadline', 'realtime', '-c:a', 'libopus'], 'av1.mp4': ['-c:v', 'libsvtav1', '-preset', '10', '-c:a', 'aac'] };
for (const [name, codec] of Object.entries(clips)) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=30:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', ...codec, '-shortest', join(dir, name)], { stdio: 'ignore' });
const server = createServer((request, response) => {
  const name = request.url.slice(1);
  if (!clips[name]) return response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title>');
  const body = readFileSync(join(dir, name)), from = Number(request.headers.range?.match(/bytes=(\d+)-/)?.[1] ?? 0);
  response.writeHead(request.headers.range ? 206 : 200, { 'content-type': name.endsWith('webm') ? 'video/webm' : 'video/mp4', 'accept-ranges': 'bytes', 'content-length': body.length - from, ...request.headers.range && { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` } }).end(body.subarray(from));
});
const port = await new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port)));
const browser = await launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
let passed = true;
try {
  const page = await browser.open(`http://localhost:${port}/`, true);
  const results = await page.run(async names => Promise.all(names.map(async name => {
    const video = document.body.appendChild(Object.assign(document.createElement('video'), { src: '/' + name }));
    const late = time => new Promise((_, fail) => setTimeout(() => fail(new Error(`等了 ${time / 1000} 秒，状态 ${video.readyState}，${video.error?.message ?? ''}`)), time));
    try { await Promise.race([video.play(), late(6000)]); } catch (error) { return [name, '不能播放：' + error.message]; }
    await new Promise(done => { video.onended = done; setTimeout(done, 5000); });
    return [name, `${video.getVideoPlaybackQuality().totalVideoFrames} 帧，声音 ${video.webkitAudioDecodedByteCount} 字节，放到 ${video.currentTime.toFixed(1)} 秒`];
  })), Object.keys(clips));
  for (const [name, result] of results) { console.log(name, result); if (name !== 'hevc.mp4' && !/^[1-9]\d* 帧，声音 [1-9]/.test(result)) passed = false; }
  console.log('版权视频', JSON.stringify(await page.run(async () => {
    const wanted = [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }], result = {};
    for (const system of ['com.widevine.alpha', 'com.apple.fps', 'org.w3.clearkey']) result[system] = await Promise.race([navigator.requestMediaKeySystemAccess(system, wanted).then(() => '支持', () => '不支持'), new Promise(done => setTimeout(done, 3000, '没有答复'))]);
    return result;
  })));
} finally { await browser.close(); server.close(); rmSync(dir, { recursive: true }); }
console.log(passed ? '通过' : '未通过');
process.exit(passed ? 0 : 1);
