// 生成应用图标和默认网站图标，放进 chromium/files，编译时替换 Chromium 原来的图片。运行：node scripts/art.mjs
// 图标或 Chromium 的文件名变了才需要重新运行。应用图标要用 Xcode 的 actool 生成。
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const SRC = process.env.CHROMIUM_SRC ?? join(homedir(), 'chromium/src');
const FILES = new URL('../chromium/files/', import.meta.url).pathname, THEME = 'chrome/app/theme/chromium/', MAC = THEME + 'mac/';
const work = mkdtempSync('/private/tmp/islet-art.');

// 应用图标与首页动效共用海豚和朱橙落日的意象。保留整条腹部留白，缩小后仍能分清胸鳍和背鳍。
const PAPER = '#f8f7f3', INK = '#181918', SUN = '#f34919';
const DOLPHIN = `M110 1070
  C111 1005 156 954 199 931 C235 912 246 905 256 857
  C291 678 351 588 482 484 C537 440 520 374 445 353
  C422 346 488 319 557 329 C632 337 668 397 722 385
  C872 352 992 375 1047 452 C1062 476 1145 460 1145 505
  C1145 534 1109 541 1059 542 C934 545 878 574 838 650
  C785 756 704 784 677 781 C669 780 672 775 677 769
  C702 738 716 697 720 660 C593 679 424 746 318 867
  C395 757 585 657 709 618 C878 562 913 524 1041 529
  C1083 530 1119 526 1131 513 C1099 532 1016 510 968 506
  C869 494 740 523 634 569 C465 640 346 774 298 882
  C286 910 290 921 310 936 C357 971 382 1031 372 1087
  C350 1050 318 1035 282 1023 C257 1015 255 1002 232 1009
  C184 1024 150 1019 110 1070Z`;
const WAVE = `M309 1095 C483 1133 636 1063 748 1011 C894 943 1024 956 1141 1037
  C1007 971 909 1001 759 1065 C600 1134 463 1152 309 1095Z`;
// 为 16/32 像素加宽尾柄与海浪，去掉在 1px 以下会粘连的下颌细线。
const SMALL = `M76 1094 C99 979 160 947 215 908 C261 673 354 561 465 476
  C539 414 480 362 407 332 C537 284 629 343 710 377
  C855 335 999 358 1060 442 C1101 458 1179 459 1174 500
  C1167 559 996 476 853 515 C669 553 405 669 312 890
  C392 958 403 1036 389 1097 C356 1052 317 1045 250 1011
  C202 1027 138 1022 76 1094Z
  M451 776 C605 630 770 583 908 566 C838 649 825 789 649 819
  Q708 739 704 676 Q596 697 451 776Z`;
const SMALL_WAVE = 'M372 1134 C639 1139 877 840 1182 1050 C852 960 691 1265 372 1134Z';

/** macOS 图层与旧式图标使用同一份无圆角的前景。 */
function artwork(small = false, mono = false) {
  const sun = mono ? '' : `<circle cx="384" cy="384" r="${small ? 268 : 246}" fill="${SUN}"/>`;
  return `<g transform="scale(${1024 / 1254})">${sun}<path fill="${mono ? '#000' : INK}" d="${small ? SMALL : DOLPHIN} ${small ? SMALL_WAVE : WAVE}"/></g>`;
}
const GLOBE = '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>';
const svg = (size, content) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">${content}</svg>`;
/** 24 格的线条图放在边长 `side`、起点 `at` 的方块里。 */
const lines = (content, at, side, color, width) => `<g transform="translate(${at} ${at}) scale(${side / 24})" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${content}</g>`;
function badge(margin, round, size) {
  const side = 1024 - 2 * margin;
  const tile = `<rect x="${margin}" y="${margin}" width="${side}" height="${side}" rx="${side * round}" fill="${PAPER}"/>`;
  return tile + `<g transform="translate(${margin} ${margin}) scale(${side / 1024})">${artwork(size <= 32)}</g>`;
}

function save(name, data) { const file = join(FILES, name); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data); return file; }
function png(name, size, content) {
  const file = join(work, 'image.svg'), target = join(FILES, name);
  writeFileSync(file, svg(size, content)); mkdirSync(dirname(target), { recursive: true });
  execFileSync('sips', ['-s', 'format', 'png', file, '--out', target], { stdio: 'ignore' });
}

// Chromium 内部产品标志和文档角标。
const logo = size => badge(0, .2237, size);
for (const size of [16, 24, 48, 64, 128, 256]) png(`${THEME}product_logo_${size}.png`, size, logo(size));
png(THEME + 'product_logo_22_mono.png', 22, artwork(true, true));
save(THEME + 'product_logo.svg', svg(1024, logo(1024)));
for (const [scale, factor] of [[100, 1], [200, 2]]) for (const size of [16, 32]) {
  png(`chrome/app/theme/default_${scale}_percent/chromium/product_logo_${size}.png`, size * factor, logo(size * factor));
}

// 没有图标的网站。16 的画布里图案占 14，与标签页上的其他图标一样大。
for (const [name, color] of [['', '#596157'], ['_dark', '#b8c0b5']]) for (const [scale, factor] of [[100, 1], [200, 2]]) for (const size of [16, 32, 64]) {
  png(`ui/resources/default_${scale}_percent/common/default_favicon${name}${size === 16 ? '' : '_' + size}.png`, size * factor, lines(GLOBE, 64, 896, color, 1.85));
}

// 应用图标。macOS 26 起由系统加圆角和光影，只提供底色和图案；旧系统用画好圆角的图片，四周留白按苹果的规格。
const icon = MAC + 'AppIcon.icon/', old = MAC + 'Assets.xcassets/AppIcon.appiconset/';
save(icon + 'Assets/mark.svg', svg(1024, artwork()));
const channels = PAPER.slice(1).match(/../g).map(pair => (parseInt(pair, 16) / 255).toFixed(5));
save(icon + 'icon.json', JSON.stringify({
  fill: { solid: `srgb:${channels.join(',')},1.00000` },
  groups: [{ layers: [{ glass: false, 'image-name': 'mark.svg', name: 'mark' }], shadow: { kind: 'none', opacity: 0.5 }, translucency: { enabled: false, value: 0.5 } }],
  'supported-platforms': { squares: ['macOS'] },
}, null, 2) + '\n');
for (const size of [16, 32, 64, 128, 256, 512, 1024]) png(`${old}appicon_${size}.png`, size, badge(100, .2237, size));
for (const [name, size] of [['icon_256x256', 256], ['icon_256x256@2x', 512]]) png(`${MAC}Assets.xcassets/Icon.iconset/${name}.png`, size, logo(size));

// 编译成 Assets.car。Xcode 新版本不再顺带生成 .icns，另用 iconutil。
const mac = join(work, 'mac');
cpSync(join(SRC, MAC, 'Assets.xcassets'), join(mac, 'Assets.xcassets'), { recursive: true });
for (const name of ['Assets.xcassets', 'AppIcon.icon']) cpSync(join(FILES, MAC, name), join(mac, name), { recursive: true });
execFileSync('python3', [join(SRC, 'tools/mac/icons/compile_car.py'), join(mac, 'Assets.xcassets')], { stdio: ['ignore', 'inherit', 'inherit'] });
cpSync(join(mac, 'Assets.car'), join(FILES, MAC, 'Assets.car'));
const set = join(work, 'app.iconset'); mkdirSync(set);
for (const size of [16, 32, 128, 256, 512]) for (const [mark, factor] of [['', 1], ['@2x', 2]]) cpSync(join(FILES, old, `appicon_${size * factor}.png`), join(set, `icon_${size}x${size}${mark}.png`));
execFileSync('iconutil', ['-c', 'icns', set, '-o', join(FILES, MAC, 'app.icns')]);
rmSync(work, { recursive: true });
