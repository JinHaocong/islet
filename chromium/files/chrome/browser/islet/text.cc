#include "chrome/browser/islet/text.h"

#include <memory>

#include "base/containers/fixed_flat_map.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/islet/state.h"
#include "third_party/icu/source/i18n/unicode/timezone.h"

namespace islet {

std::u16string Text(std::u16string_view chinese, std::u16string_view english) {
  return std::u16string(State::Get().config().chinese ? chinese : english);
}

std::u16string CityName(std::string_view timezone) {
  static constexpr auto kChinese =
      base::MakeFixedFlatMap<std::string_view, std::u16string_view>({
          {"America/Los_Angeles", u"洛杉矶"},
          {"America/New_York", u"纽约"},
          {"Asia/Hong_Kong", u"香港"},
          {"Asia/Shanghai", u"上海"},
          {"Asia/Singapore", u"新加坡"},
          {"Asia/Taipei", u"台北"},
          {"Asia/Tokyo", u"东京"},
          {"Asia/Urumqi", u"乌鲁木齐"},
          {"Europe/London", u"伦敦"},
      });
  if (State::Get().config().chinese) {
    if (const auto found = kChinese.find(timezone); found != kChinese.end()) {
      return std::u16string(found->second);
    }
  }
  std::u16string name =
      base::UTF8ToUTF16(timezone.substr(timezone.rfind('/') + 1));
  base::ReplaceChars(name, u"_", u" ", &name);
  return name;
}

std::u16string TimeIn(const std::string& timezone, base::Time time) {
  const std::unique_ptr<icu::TimeZone> zone(
      icu::TimeZone::createTimeZone(icu::UnicodeString::fromUTF8(timezone)));
  int32_t raw = 0;
  int32_t daylight = 0;
  UErrorCode status = U_ZERO_ERROR;
  zone->getOffset(time.InMillisecondsFSinceUnixEpoch(), false, raw, daylight,
                  status);
  base::Time::Exploded local;
  (time + base::Milliseconds(raw + daylight)).UTCExplode(&local);
  return base::ASCIIToUTF16(
      base::StringPrintf("%02d:%02d", local.hour, local.minute));
}

}  // namespace islet
