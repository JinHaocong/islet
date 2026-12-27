#include "chrome/browser/islet/ui/fonts.h"

namespace islet {

gfx::FontList FrameFont(int size, gfx::Font::Weight weight) {
  const gfx::Font system;
  return gfx::FontList(
      system.Derive(size - system.GetFontSize(), gfx::Font::NORMAL, weight));
}

}  // namespace islet
