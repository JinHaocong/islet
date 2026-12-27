// 浏览器外框用到的少量文字。页面里的文字在 `ui/src/text.ts`。

#ifndef CHROME_BROWSER_ISLET_TEXT_H_
#define CHROME_BROWSER_ISLET_TEXT_H_

#include <string>
#include <string_view>

#include "base/time/time.h"

namespace islet {

// 按设置里的界面语言选一种。
std::u16string Text(std::u16string_view chinese, std::u16string_view english);

// 时区所在的城市，与 `ui/src/format.ts` 的名称一致。
std::u16string CityName(std::string_view timezone);

// 24 小时制，例如 `03:17`。
std::u16string TimeIn(const std::string& timezone, base::Time time);

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_TEXT_H_
