import { drawMarks, type Mark } from './markup';

// Claude Code 2.1.358 在展开 @图片 时会跳过超过 256 KiB 的文件，且不报告错误。
const maxImage = 256 * 1024;

/** 包括小图在内都检查实际帧数，单帧 GIF 可以标注，动图只按原样发送。 */
async function isAnimated(file: File) {
  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type });
  try {
    await decoder.tracks.ready;
    // 部分单帧 GIF 也声明无限循环，Chromium 的 animated 会为真。完整文件以实际帧数为准。
    return Array.from(decoder.tracks).some(track => track.frameCount > 1 || (!track.frameCount && track.animated));
  } finally { decoder.close(); }
}

const encode = (canvas: HTMLCanvasElement, quality?: number) => new Promise<Blob>((resolve, reject) => {
  canvas.toBlob(blob => blob?.size ? resolve(blob) : reject(new Error('image')), quality ? 'image/jpeg' : 'image/png', quality);
});

/** 小图保留原始字节。静态截图标注优先保留透明度和文字清晰度，超限时才压缩。 */
export async function prepareImage(file: File, marks: Mark[] = []) {
  const animated = await isAnimated(file);
  if (!marks.length && file.size <= maxImage) return { file, animated };
  if (animated) throw new Error('animated');
  const source = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const output = (blob: Blob) => {
    const suffix = blob.type === 'image/png' ? '.png' : '.jpg';
    return { file: new File([blob], file.name.replace(/\.[^.]+$/, '') + suffix, { type: blob.type }), animated };
  };
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    // 限制超大照片占用的画布内存。每次都从原图重采样，避免多次压缩。
    let scale = Math.min(1, 4096 / Math.max(source.width, source.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      if (marks.length) {
        drawMarks(ctx, marks);
        if (!attempt) {
          const png = await encode(canvas);
          if (png.size <= maxImage) return output(png);
        }
      }
      // JPEG 没有透明通道，给透明处垫白色。
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const quality of [.93, .82, .72]) {
        const blob = await encode(canvas, quality);
        if (blob.size <= maxImage) return output(blob);
        if (quality === .72) scale *= Math.min(.9, Math.sqrt(maxImage / blob.size) * .95);
      }
    }
    throw new Error('image');
  } finally {
    source.close();
    canvas.width = canvas.height = 0;
  }
}
