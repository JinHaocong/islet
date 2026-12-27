// 端口连不上时代替网页显示的内容。只说明原因，不自动重试，也不改用 Mac 的网络。

#ifndef CHROME_BROWSER_ISLET_UI_OFFLINE_H_
#define CHROME_BROWSER_ISLET_UI_OFFLINE_H_

#include <string>

#include "base/memory/weak_ptr.h"
#include "content/public/browser/navigation_throttle.h"

namespace content {
class WebContents;
}

namespace islet {

bool IsShowingOfflinePage(content::WebContents& contents);

class OfflineThrottle : public content::NavigationThrottle {
 public:
  static void MaybeCreateAndAdd(content::NavigationThrottleRegistry& registry);

  explicit OfflineThrottle(content::NavigationThrottleRegistry& registry);
  ~OfflineThrottle() override;

  // content::NavigationThrottle:
  ThrottleCheckResult WillFailRequest() override;
  const char* GetNameForLogging() override;

 private:
  void OnTemplateRead(std::string page);

  base::WeakPtrFactory<OfflineThrottle> weak_factory_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_OFFLINE_H_
