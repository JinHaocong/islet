/** 灯塔右侧的海面。坐标和时间都以 CSS 像素、秒计，画布分辨率交给宿主管理。 */
type Brush = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const cycle = 12;

// 每个主题只排一次字。大小不同的字符和间隙在背部形成版画纹理。
function inks(ctx: Brush, dark: boolean) {
  const ink = dark ? '#e8e8df' : '#171a1b';
  const paper = dark ? '#141413' : '#f8f7f3';
  const tile = document.createElement('canvas');
  tile.width = 64; tile.height = 48;
  const pen = tile.getContext('2d')!;
  pen.fillStyle = dark ? '#686b6b' : '#95999a';
  pen.fillRect(0, 0, tile.width, tile.height);
  pen.font = 'bold 12px Menlo, monospace';
  pen.fillStyle = ink;
  const rows = ['%8@#88&M', '8%#M&B8@', '#8&%M8%#', 'M#8@B%#8'];
  rows.forEach((row, y) => [...row].forEach((glyph, x) => pen.fillText(glyph, x * 8, y * 12 + 10)));
  const pattern = ctx.createPattern(tile, 'repeat');
  pattern?.setTransform(new DOMMatrix().scale(.41));
  return { ink, paper, pattern: pattern ?? ink };
}
type Inks = ReturnType<typeof inks>;

/** 侧面的海豚沿抛物线翻身。背部到尾柄的弯曲随起跳、腾空和入水变化，胸鳍和尾叶单独摆动。 */
function dolphin(ctx: Brush, paint: Inks, progress: number) {
  const stroke = sin(progress * PI * 2.6 - .8);
  const bend = 8 + 19 * sin(progress * PI) + 4 * stroke;
  const tail = bend + 9 * sin(progress * PI * 2.6 - 1.55);
  const fill = (color: string | CanvasPattern) => { ctx.fillStyle = color; ctx.fill(); };
  // 远侧胸鳍。
  ctx.beginPath();
  ctx.moveTo(29, 4);
  ctx.quadraticCurveTo(27, 22, 8 + 5 * stroke, 24);
  ctx.lineTo(18, 4);
  fill(paint.ink);
  ctx.beginPath();
  ctx.moveTo(-70, tail - 2);
  ctx.bezierCurveTo(-53, bend - 7, -41, -9, -22, -15);
  ctx.bezierCurveTo(-19, -20, -24, -30, -30, -34);
  ctx.bezierCurveTo(-21, -35, -12, -31, -3, -18);
  ctx.bezierCurveTo(18, -21, 44, -16, 51, -5);
  ctx.quadraticCurveTo(55, 0, 55, 5);
  ctx.bezierCurveTo(62, 8, 73, 10, 71, 13);
  ctx.quadraticCurveTo(70, 16, 53, 13);
  ctx.bezierCurveTo(34, 14, 24, 17, 2, 12);
  ctx.bezierCurveTo(-34, 6, -47, bend + 2, -70, tail + 3);
  ctx.bezierCurveTo(-72, tail + 11, -80, tail + 16, -93, tail + 17);
  ctx.quadraticCurveTo(-87, tail + 10, -85, tail + 1);
  ctx.quadraticCurveTo(-95, tail - 4, -100, tail - 15);
  ctx.bezierCurveTo(-84, tail - 12, -78, tail - 10, -70, tail - 2);
  ctx.closePath();
  fill(paint.pattern);
  ctx.lineWidth = 1.45; ctx.strokeStyle = paint.ink; ctx.stroke();
  ctx.save(); ctx.clip();
  // 腹部留白，沿侧线慢慢收进尾柄。
  ctx.beginPath();
  ctx.moveTo(-63, tail);
  ctx.bezierCurveTo(-45, bend - 2, -20, -7, 5, 0);
  ctx.quadraticCurveTo(28, 8, 48, 8);
  ctx.quadraticCurveTo(58, 12, 67, 12);
  ctx.bezierCurveTo(48, 11, 29, 15, 2, 9.6);
  ctx.bezierCurveTo(-34, 4, -47, bend, -63, tail);
  fill(paint.paper);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(19, 4);
  ctx.bezierCurveTo(14, 4, 10, 8, 6, 13);
  ctx.quadraticCurveTo(-3, 23, -15, 28 + 4 * stroke);
  ctx.bezierCurveTo(0, 30 + 3 * stroke, 18, 19, 23, 7);
  fill(paint.ink);
  ctx.beginPath(); ctx.arc(43, 2.5, 2.75, 0, 2 * PI); fill(paint.paper);
  ctx.beginPath(); ctx.arc(43.5, 2.4, 1.65, 0, 2 * PI); fill(paint.ink);
}

/** 水滴以不同初速度抛出，落回水面后只保留向外扩散的波纹。 */
function splash(ctx: Brush, age: number, x: number, y: number, length: number, direction: number) {
  if (age < 0 || age > 1.55) return;
  const spread = length * (.06 + .36 * age);
  for (let i = 0; i < 3; i++) {
    ctx.globalAlpha = .63 * Math.min(1, age * 16) * (1 - age / 1.55) ** 2;
    ctx.beginPath();
    ctx.ellipse(x, y + 1.3 * i, spread * (1 - i * .18), 1 + spread * .06, 0, 0, 2 * PI);
    ctx.stroke();
  }
  for (let i = 0; i < 38; i++) {
    const t = age - .065 * (1 + sin(i * 3.9));
    const speed = .86 + .63 * cos(13.37 * i);
    const h = (speed - 1.65 * t) * t;
    if (t < 0 || h < 0) continue;
    const dx = (.62 * sin(i * 2.4) + direction * .12) * t;
    ctx.globalAlpha = (.84 - t * .86) * (.8 + .2 * cos(i));
    const size = Math.max(.75, length * (.011 + .004 * sin(i)));
    ctx.fillRect(x + dx * length, y - h * length, size, size * (1 + .9 * Math.abs(speed - 3.3 * t)));
  }
  ctx.globalAlpha = 1;
}

function leap(ctx: Brush, paint: Inks, lane: number, water: number, seconds: number, returning: boolean, calf: boolean) {
  const duration = calf ? 1.98 : 2.38;
  const u = seconds / duration;
  const length = Math.min(144, lane * .44, water * .86) * (calf ? .68 : 1);
  const height = length * (returning ? .64 : .71);
  const travel = lane * (calf ? .62 : .69);
  const start = lane * (calf ? .12 : .155);
  const x = start + travel * u;
  const rise = 4 * height * u * (1 - u);
  const angle = Math.atan2(4 * height * (2 * u - 1), travel);
  ctx.save();
  if (returning) { ctx.translate(lane, 0); ctx.scale(-1, 1); }
  const surface = water + (calf ? 5 : 0);
  // 吻部和尾鳍依次穿过水面，分别带起水珠和余波。
  splash(ctx, seconds + duration * .126, start + length * .044, surface, length * .63, -1);
  splash(ctx, seconds - duration * .115, start + length * .15, surface, length * .85, 1);
  if (u > -.23 && u < 1.23) {
    ctx.save();
    ctx.beginPath(); ctx.rect(-lane, -water, 3 * lane, surface + water); ctx.clip();
    ctx.translate(x, surface - rise);
    ctx.rotate(angle); ctx.scale(length / 171, length / 171);
    // 尾叶在身后，令重心与运动曲线的切线吻合。
    ctx.translate(10, -1);
    dolphin(ctx, paint, u);
    ctx.restore();
    // 倒影被波浪打断成短线，腾空时逐渐变淡。
    const reflected = Math.max(0, Math.min(1, (u + .23) * 6, (1.23 - u) * 6));
    ctx.globalAlpha = reflected * (.27 - .21 * Math.max(0, rise / height));
    for (let i = 0; i < 11; i++) {
      const span = length * (.10 + .043 * cos(i * 7.3)) * (1 - i / 14);
      ctx.fillRect(x + length * .1 * sin(i * 4.4 + u * 8) - span, surface + 2 + i * 1.52, span * 2, .93);
    }
  }
  splash(ctx, seconds - duration * .838, start + travel - length * .062, surface, length, 1);
  splash(ctx, seconds - duration * 1.048, start + travel + length * .019, surface, length * .68, -1);
  ctx.restore();
}

/** 只在尺寸或主题变化时重建画笔，避免帧循环读取布局。 */
export function seaPainter(ctx: Brush, width: number, height: number, dark: boolean) {
  const paint = inks(ctx, dark);
  const water = height * .772;
  const coast = height * .34;
  const lane = width - coast;
  return (seconds: number) => {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = paint.ink; ctx.strokeStyle = paint.ink; ctx.lineWidth = .7;
    const phase = (seconds + .78) % cycle;
    const angle = phase * 2 * PI / cycle;
    // 断续的海面水平排线，延续小岛原有的刻线语言。
    for (let i = 0; i < 94; i++) {
      const p = (i * .618034) % 1;
      const k = (.5 + .5 * cos(i * 3.74)) ** 1.6;
      const x = width * p + 5 * sin(i + angle * 3);
      const y = water + k * Math.min(27, height * .18) + sin(i * 2 + angle * 4) * 1.1;
      const len = (.014 + .035 * (.5 + .5 * sin(angle * 5 + i))) * width;
      ctx.globalAlpha = (.26 + .21 * cos(i + angle * 4)) * (1 - k * .75);
      ctx.fillRect(x, y, len, i % 3 ? .65 : .96);
    }
    ctx.globalAlpha = 1;
    ctx.save(); ctx.translate(coast, 0);
    const returning = (phase + .8) % cycle >= cycle / 2;
    const t = (phase + .8) % (cycle / 2) - .8;
    leap(ctx, paint, lane, water, t - (returning ? 1.05 : .92), returning, true);
    leap(ctx, paint, lane, water, t, returning, false);
    ctx.restore();
  };
}
