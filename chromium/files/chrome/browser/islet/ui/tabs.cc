#include "chrome/browser/islet/ui/tabs.h"

#include <memory>
#include <optional>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/strcat.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/islet/address.h"
#include "chrome/browser/islet/ui/islet_ui.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_delegate.h"
#include "content/public/browser/web_ui.h"
#include "ui/base/base_window.h"

namespace islet {
namespace {

// 只关联最初的编辑页。刷新、关闭或离开后不能误跳到用户后来打开的网页。
const char kOriginalKey = 0;
struct Original : public base::SupportsUserData::Data {
  explicit Original(content::WebContents& from)
      : document(from.GetPrimaryMainFrame()->GetWeakDocumentPtr()) {}
  const content::WeakDocumentPtr document;
};

bool ReturnToOriginal(content::WebContents& from) {
  auto* original = static_cast<Original*>(from.GetUserData(&kOriginalKey));
  auto* frame = original ? original->document.AsRenderFrameHostIfValid() : nullptr;
  if (!frame || !frame->IsInPrimaryMainFrame() ||
      PageKind(frame->GetLastCommittedURL()) != "newtab") {
    return false;
  }
  auto* tab = content::WebContents::FromRenderFrameHost(frame);
  if (!tab || !tab->GetDelegate()) {
    return false;
  }
  tab->GetDelegate()->ActivateContents(tab);
  return true;
}

// 普通新标签页彼此独立。重复取回同一条提问时，回到正在编辑的标签页。
bool IsSamePage(const GURL& open, const GURL& wanted) {
  const std::string_view kind = PageKind(wanted);
  if (kind == "settings") {
    return PageKind(open) == kind;
  }
  if (wanted.path() == "/newtab/claude" &&
      wanted.query().starts_with("reuse=")) {
    return open == wanted;
  }
  return kind == "claude" && open.GetWithoutRef() == wanted;
}

// 只有应用级提醒使用空 profile，直接定位任一窗口里的原会话。
bool SwitchTo(Profile* profile,
              const GURL& url,
              const content::WebContents* except) {
  bool found = false;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* browser) {
        TabStripModel* const tabs = browser->GetTabStripModel();
        if ((profile && browser->GetProfile() != profile) ||
            !browser->GetWindow()) {
          return true;
        }
        for (int i = 0; i < tabs->count(); ++i) {
          content::WebContents* const contents = tabs->GetWebContentsAt(i);
          if (contents == except ||
              !IsSamePage(contents->GetVisibleURL(), url)) {
            continue;
          }
          tabs->ActivateTabAt(i);
          browser->GetWindow()->Activate();
          if (contents->GetVisibleURL() != url) {
            contents->GetController().LoadURL(url, content::Referrer(),
                                              ui::PAGE_TRANSITION_AUTO_TOPLEVEL,
                                              std::string());
          }
          found = true;
          return false;
        }
        return true;
      });
  return found;
}

void OpenTab(NavigateParams& params) {
  params.disposition = ui::mojom::WindowOpenDisposition::kNewForegroundTab;
  Navigate(&params);
}

}  // namespace

void ShowPage(BrowserWindowInterface& browser, std::string_view page) {
  const GURL url = PageUrl(page);
  if (!SwitchTo(browser.GetProfile(), url, nullptr)) {
    NavigateParams params(&browser, url, ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
    OpenTab(params);
  }
}

bool ShowPage(content::WebContents& from, std::string_view page, bool new_tab) {
  if (page == "newtab/return-draft" && !new_tab) {
    return ReturnToOriginal(from);
  }
  const GURL url = PageUrl(page);
  Profile* const profile =
      Profile::FromBrowserContext(from.GetBrowserContext());
  if (SwitchTo(profile, url, &from)) {
    return true;
  }
  if (new_tab) {
    NavigateParams params(profile, url, ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
    params.source_contents = &from;
    OpenTab(params);
    if (page.starts_with("newtab/claude?reuse=") &&
        params.navigated_or_inserted_contents) {
      params.navigated_or_inserted_contents->SetUserData(
          &kOriginalKey, std::make_unique<Original>(from));
    }
  }
  return new_tab;
}

bool ViewingChat(std::string_view chat) {
  const GURL url = PageUrl(base::StrCat({"claude/", chat}));
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    if (!window->GetWindow() || !window->GetWindow()->IsActive()) {
      continue;
    }
    content::WebContents* const active =
        window->GetTabStripModel()->GetActiveWebContents();
    if (active && IsSamePage(active->GetVisibleURL(), url)) {
      return true;
    }
  }
  return false;
}

void ShowChat(std::string_view chat) {
  const GURL url = PageUrl(base::StrCat({"claude/", chat}));
  if (SwitchTo(nullptr, url, nullptr)) {
    return;
  }
  // 会话可能已经移到后台，或者用户已关闭全部窗口。
  if (Profile* profile = ProfileManager::GetLastUsedProfileIfLoaded()) {
    NavigateParams params(profile, url, ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
    params.window_action = NavigateParams::WindowAction::kShowWindow;
    OpenTab(params);
  }
}

bool AskBeforeClosing(content::WebContents* contents) {
  content::WebUI* const web_ui = contents ? contents->GetWebUI() : nullptr;
  IsletUI* const page =
      web_ui ? web_ui->GetController()->GetAs<IsletUI>() : nullptr;
  if (!page || !page->AskBeforeClosing()) {
    return false;
  }
  // 询问显示在这个标签页里，要切换过去。标签栏正在处理关闭，等它结束后再切换，否则会崩溃。
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](base::WeakPtr<content::WebContents> contents) {
                       if (contents && contents->GetDelegate()) {
                         contents->GetDelegate()->ActivateContents(
                             contents.get());
                       }
                     },
                     contents->GetWeakPtr()));
  return true;
}

}  // namespace islet
