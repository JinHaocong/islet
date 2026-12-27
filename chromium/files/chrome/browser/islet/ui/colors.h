#ifndef CHROME_BROWSER_ISLET_UI_COLORS_H_
#define CHROME_BROWSER_ISLET_UI_COLORS_H_

#include "ui/color/color_provider_key.h"

namespace ui {
class ColorProvider;
}

namespace islet {

// 标签栏、工具栏和地址栏的颜色，排在其他配色之后。
void AddFrameColorMixer(ui::ColorProvider* provider,
                        const ui::ColorProviderKey& key);

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_COLORS_H_
