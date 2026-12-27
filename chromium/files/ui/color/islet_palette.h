// Islet V8 原生外框，和页面主题使用同一组颜色。

#ifndef UI_COLOR_ISLET_PALETTE_H_
#define UI_COLOR_ISLET_PALETTE_H_

#include "third_party/skia/include/core/SkColor.h"

namespace ui {

struct IsletPalette {
  SkColor ground;       // 页面底色
  SkColor paper;        // 工具栏、弹出层
  SkColor soft;         // 输入框、悬停
  SkColor line;         // 分隔线
  SkColor strip;        // 标签栏
  SkColor strip_hover;  // 悬停的标签
  SkColor ink;          // 正文
  SkColor muted;        // 次要文字和图标
  SkColor dim;          // 输入提示、下拉箭头
  SkColor success;      // 已连接
  SkColor tint;         // 主色
  SkColor tint_soft;
  SkColor tint_line;
  SkColor on_tint;  // 主色按钮上的文字
  SkColor danger;
  SkColor danger_soft;
  SkAlpha hover;  // 用 ink 叠出悬停颜色时的不透明度
};

inline constexpr IsletPalette kIsletLight = {
    .ground = SkColorSetRGB(0xF8, 0xF7, 0xF3),
    .paper = SkColorSetRGB(0xFD, 0xFC, 0xF9),
    .soft = SkColorSetRGB(0xF0, 0xEF, 0xEB),
    .line = SkColorSetRGB(0xDB, 0xDA, 0xD4),
    .strip = SkColorSetRGB(0xEB, 0xEA, 0xE6),
    .strip_hover = SkColorSetRGB(0xF3, 0xF2, 0xEF),
    .ink = SkColorSetRGB(0x1B, 0x1B, 0x1A),
    .muted = SkColorSetRGB(0x66, 0x65, 0x5F),
    .dim = SkColorSetRGB(0x7F, 0x7D, 0x78),
    .success = SkColorSetRGB(0x38, 0x83, 0x62),
    .tint = SkColorSetRGB(0x1B, 0x1B, 0x1A),
    .tint_soft = SkColorSetRGB(0xEA, 0xE9, 0xE3),
    .tint_line = SkColorSetRGB(0xC7, 0xC6, 0xBF),
    .on_tint = SkColorSetRGB(0xF8, 0xF7, 0xF3),
    .danger = SkColorSetRGB(0xAA, 0x39, 0x30),
    .danger_soft = SkColorSetRGB(0xFA, 0xE9, 0xE6),
    .hover = 0x14,
};

inline constexpr IsletPalette kIsletDark = {
    .ground = SkColorSetRGB(0x14, 0x14, 0x13),
    .paper = SkColorSetRGB(0x19, 0x19, 0x18),
    .soft = SkColorSetRGB(0x27, 0x27, 0x25),
    .line = SkColorSetRGB(0x3A, 0x39, 0x36),
    .strip = SkColorSetRGB(0x0E, 0x0E, 0x0E),
    .strip_hover = SkColorSetRGB(0x22, 0x22, 0x21),
    .ink = SkColorSetRGB(0xF7, 0xF5, 0xEE),
    .muted = SkColorSetRGB(0xB3, 0xB2, 0xAB),
    .dim = SkColorSetRGB(0x9B, 0x9A, 0x94),
    .success = SkColorSetRGB(0x7B, 0xB4, 0x99),
    .tint = SkColorSetRGB(0xF7, 0xF5, 0xEE),
    .tint_soft = SkColorSetRGB(0x31, 0x31, 0x2F),
    .tint_line = SkColorSetRGB(0x49, 0x48, 0x42),
    .on_tint = SkColorSetRGB(0x14, 0x14, 0x13),
    .danger = SkColorSetRGB(0xFF, 0xB3, 0xA8),
    .danger_soft = SkColorSetRGB(0x47, 0x28, 0x25),
    .hover = 0x1C,
};

constexpr const IsletPalette& GetIsletPalette(bool dark) {
  return dark ? kIsletDark : kIsletLight;
}

}  // namespace ui

#endif  // UI_COLOR_ISLET_PALETTE_H_
