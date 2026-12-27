#include "chrome/browser/islet/ui/colors.h"

#include "chrome/browser/ui/color/chrome_color_id.h"
#include "ui/color/color_id.h"
#include "ui/color/color_mixer.h"
#include "ui/color/color_provider.h"
#include "ui/color/color_recipe.h"
#include "ui/color/islet_palette.h"

namespace islet {

void AddFrameColorMixer(ui::ColorProvider* provider,
                        const ui::ColorProviderKey& key) {
  const ui::IsletPalette& c = ui::GetIsletPalette(
      key.color_mode == ui::ColorProviderKey::ColorMode::kDark);
  constexpr SkAlpha kDisabled = 0x61;  // 38%
  ui::ColorMixer& mixer = provider->AddMixer();

  mixer[kColorTabForegroundActiveFrameActive] = {c.ink};
  mixer[kColorTabForegroundActiveFrameInactive] = {c.ink};
  mixer[kColorTabForegroundInactiveFrameActive] = {c.muted};
  mixer[kColorTabForegroundInactiveFrameInactive] = {c.muted};
  mixer[kColorTabForegroundInactiveHoverFrameActive] = {c.muted};
  mixer[kColorTabForegroundInactiveHoverFrameInactive] = {c.muted};
  mixer[kColorNewTabButtonBackgroundFrameActive] = {SK_ColorTRANSPARENT};
  mixer[kColorNewTabButtonBackgroundFrameInactive] = {SK_ColorTRANSPARENT};
  mixer[kColorNewTabButtonCRForegroundFrameInactive] = {c.muted};
  mixer[kColorTabStripControlButtonInkDrop] = {c.soft};
  mixer[kColorTabStripControlButtonInkDropFrameInactive] = {c.soft};

  mixer[kColorToolbar] = {c.paper};
  mixer[kColorToolbarTopSeparatorFrameActive] = {c.paper};
  mixer[kColorToolbarTopSeparatorFrameInactive] = {c.paper};
  mixer[kColorToolbarContentAreaSeparator] = {c.line};
  mixer[kColorToolbarSeparator] = {c.line};
  mixer[kColorToolbarExtensionSeparatorEnabled] = {c.line};
  mixer[kColorToolbarText] = {c.ink};
  mixer[kColorToolbarTextDisabled] = {SkColorSetA(c.ink, kDisabled)};
  mixer[kColorToolbarButtonText] = {c.ink};
  mixer[kColorToolbarButtonIcon] = {c.ink};
  mixer[kColorToolbarButtonIconInactive] = {c.ink};
  mixer[kColorToolbarButtonIconHovered] = {c.ink};
  mixer[kColorToolbarButtonIconPressed] = {c.ink};
  mixer[kColorToolbarButtonIconDisabled] = {SkColorSetA(c.muted, kDisabled)};
  mixer[kColorToolbarInkDropHover] = {SkColorSetA(c.ink, c.hover)};
  // 按下时会同时叠上悬停的颜色，这里不再加深。
  mixer[kColorToolbarInkDropRipple] = {SK_ColorTRANSPARENT};

  mixer[kColorLocationBarBackground] = {c.soft};
  mixer[kColorLocationBarBackgroundHovered] = {c.soft};
  mixer[kColorOmniboxIconBackground] = {SK_ColorTRANSPARENT};
  mixer[kColorOmniboxText] = {c.ink};
  // 与页面输入框的提示文字相同。
  mixer[kColorOmniboxForegroundDisabled] = {c.dim};
  // 地址只用一种颜色，与稿件相同。
  mixer[kColorOmniboxTextDimmed] = {c.ink};
  mixer[kColorOmniboxResultsBackground] = {c.paper};
  mixer[kColorOmniboxResultsBackgroundHovered] = {c.ground};
  mixer[kColorOmniboxResultsBackgroundSelected] = {c.tint_soft};
}

}  // namespace islet
