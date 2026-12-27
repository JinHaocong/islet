#include "chrome/browser/islet/ui/views/quit.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/chrome_browser_application_mac.h"
#include "chrome/browser/islet/state.h"
#include "chrome/browser/islet/ui/views/panels.h"
#include "chrome/browser/lifetime/browser_shutdown.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/toolbar/toolbar_view.h"
#include "ui/base/base_window.h"

namespace islet {
namespace {

bool g_confirmed = false;

// 最近用过的窗口。只有地址栏的小窗口没有工具栏，不能用来询问。
Panels* FindPanels() {
  Panels* found = nullptr;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* browser) {
        BrowserView* const view =
            BrowserView::GetBrowserViewForBrowser(browser);
        found = view && view->toolbar() ? view->toolbar()->islet_panels()
                                        : nullptr;
        return !found;
      });
  return found;
}

}  // namespace

bool AskBeforeQuitting() {
  // 系统结束会话或 Chromium 已要求静默退出时不能再弹窗等待。
  if (std::exchange(g_confirmed, false) || browser_shutdown::IsTryingToQuit() ||
      browser_shutdown::ShouldIgnoreUnloadHandlers()) {
    return false;
  }
  Panels* panels = FindPanels();
  if (!panels && State::Get().active_sessions() > 0) {
    // 窗口都关了但还有会话在运行，打开一个窗口来询问。
    chrome::NewEmptyWindow(ProfileManager::GetLastUsedProfileIfLoaded());
    panels = FindPanels();
  }
  if (!panels) {
    return false;
  }
  panels->browser().GetWindow()->Activate();
  panels->Show(mojom::Panel::kQuit);
  return true;
}

void Quit() {
  g_confirmed = true;
  // 退出会销毁调用这里的页面，等它返回后再开始。
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&chrome_browser_application_mac::Terminate));
}

}  // namespace islet
