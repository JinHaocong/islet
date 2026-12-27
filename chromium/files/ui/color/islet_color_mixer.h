#ifndef UI_COLOR_ISLET_COLOR_MIXER_H_
#define UI_COLOR_ISLET_COLOR_MIXER_H_

#include "base/component_export.h"
#include "ui/color/color_provider_key.h"

namespace ui {

class ColorProvider;

// 换掉系统色，菜单、弹窗和自带页面都从系统色取色，会一起变成 Islet 的配色。
// 必须紧跟在系统色后面，否则之前已经取过的颜色不会变。
COMPONENT_EXPORT(COLOR)
void AddIsletColorMixer(ColorProvider* provider, const ColorProviderKey& key);

}  // namespace ui

#endif  // UI_COLOR_ISLET_COLOR_MIXER_H_
