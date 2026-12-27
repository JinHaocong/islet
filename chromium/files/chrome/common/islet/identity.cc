#include "chrome/common/islet/identity.h"

#include <memory>

#include "base/command_line.h"
#include "third_party/icu/source/i18n/unicode/timezone.h"
#include "ui/base/ui_base_switches.h"

namespace islet {
namespace {
// 这两个名字在 blink 里也用到，见 `islet_identity.cc` 和 `timezone_controller.cc`。
constexpr char kTimezone[] = "islet-timezone";
constexpr char kHideGpu[] = "islet-hide-gpu";
}  // namespace

void AddIdentity(const Identity& identity, base::CommandLine& command_line) {
  command_line.AppendSwitchASCII(kTimezone, identity.timezone);
  // 已经有这一项时，浏览器不再写入界面语言，网页只能看到设置里的语言。
  command_line.AppendSwitchASCII(switches::kLang, identity.language);
  if (identity.hide_gpu) {
    command_line.AppendSwitch(kHideGpu);
  }
}

void ApplyTimezone(const base::CommandLine& command_line) {
  const std::string name = command_line.GetSwitchValueASCII(kTimezone);
  if (name.empty()) {
    return;
  }
  std::unique_ptr<icu::TimeZone> zone(
      icu::TimeZone::createTimeZone(icu::UnicodeString::fromUTF8(name)));
  // 名称写错时用标准时间，不退回 Mac 的时区。
  icu::TimeZone::adoptDefault(zone && *zone != icu::TimeZone::getUnknown()
                                  ? zone.release()
                                  : icu::TimeZone::getGMT()->clone());
}

}  // namespace islet
