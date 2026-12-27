#include "ui/color/islet_color_mixer.h"

#include "ui/color/color_id.h"
#include "ui/color/color_mixer.h"
#include "ui/color/color_provider.h"
#include "ui/color/color_recipe.h"
#include "ui/color/color_transform.h"
#include "ui/color/islet_palette.h"

namespace ui {

void AddIsletColorMixer(ColorProvider* provider, const ColorProviderKey& key) {
  const IsletPalette& c =
      GetIsletPalette(key.color_mode == ColorProviderKey::ColorMode::kDark);
  ColorMixer& mixer = provider->AddMixer();

  for (ColorId id : {kColorSysPrimary, kColorSysSecondary, kColorSysTertiary,
                     kColorSysOnPrimaryContainer, kColorSysOnSecondaryContainer,
                     kColorSysOnTertiaryContainer, kColorSysOnTonalContainer,
                     kColorSysOnBaseTonalContainer, kColorSysOnHeaderPrimary,
                     kColorSysOnHeaderPrimaryInactive,
                     kColorSysStateFocusRing}) {
    mixer[id] = {c.tint};
  }
  for (ColorId id :
       {kColorSysOnPrimary, kColorSysOnSecondary, kColorSysOnTertiary}) {
    mixer[id] = {c.on_tint};
  }
  for (ColorId id :
       {kColorSysPrimaryContainer, kColorSysSecondaryContainer,
        kColorSysTertiaryContainer, kColorSysTonalContainer,
        kColorSysBaseTonalContainer}) {
    mixer[id] = {c.tint_soft};
  }

  for (ColorId id : {kColorSysSurface, kColorSysBase,
                     kColorSysBaseContainerElevated,
                     kColorSysSurfaceContainerLowest, kColorSysHeaderContainer,
                     kColorSysHeaderContainerInactive}) {
    mixer[id] = {c.paper};
  }
  for (ColorId id : {kColorSysSurface1, kColorSysSurface2, kColorSysSurface3,
                     kColorSysBaseContainer, kColorSysNeutralContainer,
                     kColorSysSurfaceContainerLow, kColorSysSurfaceContainer}) {
    mixer[id] = {c.ground};
  }
  for (ColorId id : {kColorSysSurface4, kColorSysSurface5,
                     kColorSysSurfaceVariant, kColorSysOmniboxContainer,
                     kColorSysSurfaceContainerHigh,
                     kColorSysSurfaceContainerHighest}) {
    mixer[id] = {c.soft};
  }
  for (ColorId id : {kColorSysHeader, kColorSysHeaderInactive}) {
    mixer[id] = {c.strip};
  }
  for (ColorId id :
       {kColorSysStateHeaderHover, kColorSysStateHeaderHoverInactive}) {
    mixer[id] = {c.strip_hover};
  }
  for (ColorId id : {kColorSysDivider, kColorSysTonalOutline,
                     kColorSysNeutralOutline, kColorSysOnHeaderDivider,
                     kColorSysOnHeaderDividerInactive}) {
    mixer[id] = {c.line};
  }

  for (ColorId id : {kColorSysOnSurface, kColorSysOnSurfacePrimary,
                     kColorSysOnSurfacePrimaryInactive,
                     kColorSysStateOnTextHighlight, kColorSysInverseSurface}) {
    mixer[id] = {c.ink};
  }
  for (ColorId id : {kColorSysOnSurfaceVariant, kColorSysOnSurfaceSubtle,
                     kColorSysOnSurfaceSecondary, kColorSysOutline}) {
    mixer[id] = {c.muted};
  }
  mixer[kColorSysInverseOnSurface] = {c.paper};
  mixer[kColorSysStateTextHighlight] = {c.tint_line};
  mixer[kColorSysStateHoverOnSubtle] = {SkColorSetA(c.ink, c.hover)};

  mixer[kColorSysError] = {c.danger};
  mixer[kColorSysErrorContainer] = {c.danger_soft};
  mixer[kColorSysOnErrorContainer] = {c.danger};
}

}  // namespace ui
