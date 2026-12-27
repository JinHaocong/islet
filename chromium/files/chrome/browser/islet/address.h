// Islet 自己的页面。内部地址是 `chrome://islet/…`，只有 Chromium 自带页面才有的
// 保护对它同样有效；用户看到和输入的是 `islet://…`。

#ifndef CHROME_BROWSER_ISLET_ADDRESS_H_
#define CHROME_BROWSER_ISLET_ADDRESS_H_

#include <string>
#include <string_view>

#include "url/gurl.h"

namespace islet {

inline constexpr char kHost[] = "islet";
inline constexpr char kNewTab[] = "newtab";
inline constexpr char kNewClaude[] = "newtab/claude";
inline constexpr char kWelcome[] = "welcome";
inline constexpr char kSettings[] = "settings/network";

GURL PageUrl(std::string_view page);
// 包括 `chrome://newtab`，新标签页对外一直用这个地址。
bool IsPage(const GURL& url);
// `chrome://islet/claude/编号` 的前一段是 `claude`。不是 Islet 的页面时为空。
std::string_view PageKind(const GURL& url);
// 地址栏里显示的文字。新标签页显示为空，聊天显示项目名，不显示编号。
std::u16string DisplayAddress(const GURL& url);

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_ADDRESS_H_
