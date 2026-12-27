#include "chrome/browser/islet/ui/offline.h"

#include <memory>
#include <utility>

#include "base/apple/bundle_locations.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/strings/escape.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/values.h"
#include "chrome/browser/islet/state.h"
#include "chrome/browser/islet/text.h"
#include "chrome/browser/islet/ui/tabs.h"
#include "components/security_interstitials/content/security_interstitial_controller_client.h"
#include "components/security_interstitials/content/security_interstitial_page.h"
#include "components/security_interstitials/content/security_interstitial_tab_helper.h"
#include "components/security_interstitials/content/settings_page_helper.h"
#include "components/security_interstitials/core/controller_client.h"
#include "components/security_interstitials/core/metrics_helper.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/web_contents.h"
#include "net/base/net_errors.h"

namespace islet {
namespace {

using security_interstitials::SecurityInterstitialControllerClient;

// 用来认出这种提示页。
const int kOfflinePage = 0;

std::string ReadTemplate() {
  std::string page;
  base::ReadFileToString(base::apple::OuterBundlePath()
                             .Append("Contents")
                             .Append("Resources")
                             .Append("ui")
                             .Append("offline.html"),
                         &page);
  return page;
}

std::string Escaped(std::u16string_view text) {
  return base::EscapeForHTML(base::UTF16ToUTF8(text));
}

// 页面上的两个按钮借用 Chromium 安全提示页的通道，普通网页用不了。
class OfflinePage : public security_interstitials::SecurityInterstitialPage {
 public:
  OfflinePage(content::WebContents* contents,
              const GURL& url,
              std::string page)
      : SecurityInterstitialPage(
            contents,
            url,
            std::make_unique<SecurityInterstitialControllerClient>(
                contents,
                nullptr,
                nullptr,
                std::string(),
                GURL(),
                nullptr)),
        page_(std::move(page)) {}

  std::string GetHTMLContents() override {
    const uint16_t number = State::Get().config().port;
    const std::u16string port = base::NumberToString16(number);
    const auto title = number ? Text(u"端口 " + port + u" 连不上",
                                     u"Can’t connect to port " + port)
                              : Text(u"尚未确认代理配置",
                                     u"Proxy settings not verified");
    const auto detail =
        number ? Text(u"网页已停止加载，没有改用 Mac 的网络。请确认代理软件正在运行。",
                      u"Pages have stopped loading and Islet did not switch to the "
                      u"Mac’s network. Make sure your proxy app is running.")
               : Text(u"已暂停外部请求。请检查 Islet 后台和设置文件，恢复后重试。",
                      u"External requests paused. Check the Islet service and "
                      u"settings, then retry.");
    return base::ReplaceStringPlaceholders(
        page_,
        {Escaped(Text(u"zh-CN", u"en")), Escaped(title), Escaped(detail),
         Escaped(Text(u"修改端口", u"Change port")),
         Escaped(Text(u"重试", u"Retry")),
         web_contents()->GetColorMode() == ui::ColorProviderKey::ColorMode::kDark
             ? "dark"
             : "light"},
        nullptr);
  }

  void OnInterstitialClosing() override {}

  void CommandReceived(const std::string& command) override {
    int code = 0;
    base::StringToInt(command, &code);
    if (code == security_interstitials::CMD_RELOAD) {
      web_contents()->GetController().Reload(content::ReloadType::NORMAL,
                                             /*check_for_repost=*/true);
    } else if (code == security_interstitials::CMD_OPEN_DIAGNOSTIC) {
      ShowPage(*web_contents(), "settings/network?focus=port", /*new_tab=*/true);
    }
  }

  TypeID GetTypeForTesting() override { return &kOfflinePage; }

 private:
  void PopulateInterstitialStrings(base::DictValue& load_time_data) override {}

  const std::string page_;
};

}  // namespace

bool IsShowingOfflinePage(content::WebContents& contents) {
  auto* const helper =
      security_interstitials::SecurityInterstitialTabHelper::FromWebContents(
          &contents);
  // 名字里的 ForTesting 只是说 Chromium 自己只在测试里用，返回的是当前提示页。
  auto* const page =
      helper ? helper->GetBlockingPageForCurrentlyCommittedNavigationForTesting()
             : nullptr;
  return page && page->GetTypeForTesting() == &kOfflinePage;
}

// static
void OfflineThrottle::MaybeCreateAndAdd(
    content::NavigationThrottleRegistry& registry) {
  // 网页里的框架用 Chromium 自带的提示。
  if (registry.GetNavigationHandle().IsInPrimaryMainFrame()) {
    registry.AddThrottle(std::make_unique<OfflineThrottle>(registry));
  }
}

OfflineThrottle::OfflineThrottle(content::NavigationThrottleRegistry& registry)
    : NavigationThrottle(registry) {}

OfflineThrottle::~OfflineThrottle() = default;

content::NavigationThrottle::ThrottleCheckResult
OfflineThrottle::WillFailRequest() {
  if (navigation_handle()->GetNetErrorCode() !=
      net::ERR_PROXY_CONNECTION_FAILED) {
    return PROCEED;
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&ReadTemplate),
      base::BindOnce(&OfflineThrottle::OnTemplateRead,
                     weak_factory_.GetWeakPtr()));
  return DEFER;
}

const char* OfflineThrottle::GetNameForLogging() {
  return "IsletOfflineThrottle";
}

void OfflineThrottle::OnTemplateRead(std::string page) {
  const net::Error error = navigation_handle()->GetNetErrorCode();
  if (page.empty()) {
    CancelDeferredNavigation({CANCEL, error});
    return;
  }
  auto offline = std::make_unique<OfflinePage>(
      navigation_handle()->GetWebContents(), navigation_handle()->GetURL(),
      std::move(page));
  const std::string html = offline->GetHTMLContents();
  security_interstitials::SecurityInterstitialTabHelper::AssociateBlockingPage(
      navigation_handle(), std::move(offline));
  CancelDeferredNavigation({CANCEL, error, html});
}

}  // namespace islet
