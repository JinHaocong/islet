#include "third_party/blink/renderer/core/islet/islet_identity.h"

#include <atomic>

#include "base/command_line.h"
#include "third_party/blink/public/web/web_islet_identity.h"
#include "third_party/blink/renderer/core/inspector/locale_controller.h"
#include "third_party/blink/renderer/core/timezone/timezone_controller.h"
#include "third_party/blink/renderer/platform/wtf/text/strcat.h"
#include "third_party/blink/renderer/platform/wtf/wtf.h"

namespace blink {
namespace {

std::atomic<bool>& HideGpu() {
  static std::atomic<bool> hide(
      base::CommandLine::ForCurrentProcess()->HasSwitch("islet-hide-gpu"));
  return hide;
}

}  // namespace

bool IsletHidesGpu() {
  return HideGpu().load(std::memory_order_relaxed);
}

String IsletGenericGpu(const String& name) {
  // 形如 `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)`。
  const String before("Metal Renderer: ");
  const wtf_size_t found = name.find(before);
  if (found == kNotFound) {
    return "Apple GPU";
  }
  const wtf_size_t start = found + before.length();
  const wtf_size_t end = name.find(',', start);
  return StrCat({name.subview(0, start), "Apple GPU",
                 end == kNotFound ? StringView("") : name.subview(end)});
}

// static
void WebIsletIdentity::Change(const WebString& timezone,
                              const WebString& language,
                              bool hide_gpu) {
  DCHECK(IsMainThread());
  TimeZoneController::SetIsletTimeZone(timezone);
  LocaleController::instance().SetEmbedderLocale(language);
  HideGpu().store(hide_gpu, std::memory_order_relaxed);
}

}  // namespace blink
