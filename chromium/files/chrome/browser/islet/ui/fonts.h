// 与页面使用相同的 macOS 系统字体，由系统选择中英文和数字字形。

#ifndef CHROME_BROWSER_ISLET_UI_FONTS_H_
#define CHROME_BROWSER_ISLET_UI_FONTS_H_

#include "ui/gfx/font.h"
#include "ui/gfx/font_list.h"

namespace islet {

gfx::FontList FrameFont(int size,
                        gfx::Font::Weight weight = gfx::Font::Weight::NORMAL);

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_FONTS_H_
