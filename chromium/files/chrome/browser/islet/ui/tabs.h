// 打开、切换和关闭 Islet 自己的页面。

#ifndef CHROME_BROWSER_ISLET_UI_TABS_H_
#define CHROME_BROWSER_ISLET_UI_TABS_H_

#include <string_view>

class BrowserWindowInterface;

namespace content {
class WebContents;
}

namespace islet {

// 从菜单、快捷键和工具栏打开页面。已经打开时切换过去，否则打开新标签页。
void ShowPage(BrowserWindowInterface& browser, std::string_view page);

// 从 Islet 的页面里打开另一个页面，规则见 `page.mojom`。
bool ShowPage(content::WebContents& from, std::string_view page, bool new_tab);

// 桌面通知只在用户没看这个会话时弹出，点击后打开或定位到原会话。
bool ViewingChat(std::string_view chat);
void ShowChat(std::string_view chat);

// 关闭标签页前调用。返回真时先不关，由页面询问。
bool AskBeforeClosing(content::WebContents* contents);

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_TABS_H_
