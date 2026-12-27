// 应用启动时要做的事，以及设置变化后要告诉浏览器的内容。

#ifndef CHROME_BROWSER_ISLET_UI_MAIN_PARTS_H_
#define CHROME_BROWSER_ISLET_UI_MAIN_PARTS_H_

#include "base/scoped_observation.h"
#include "chrome/browser/chrome_browser_main_extra_parts.h"
#include "chrome/browser/islet/state.h"

namespace islet {

// 在读取命令行之前调用：读设置，并关掉谷歌账号同步等不做的功能。
void PrepareBrowser();

class MainParts : public ChromeBrowserMainExtraParts, public State::Observer {
 public:
  MainParts();
  ~MainParts() override;

  // ChromeBrowserMainExtraParts:
  void PostProfileInit(Profile* profile, bool is_initial_profile) override;
  void PreMainMessageLoopRun() override;
  void PostMainMessageLoopRun() override;

  // State::Observer:
  void OnIsletChanged(const Snapshot& before) override;

 private:
  base::ScopedObservation<State, State::Observer> observation_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_MAIN_PARTS_H_
