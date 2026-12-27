// 首次设置完成之前，工具栏右边的按钮都不显示，地址不能修改。

#ifndef CHROME_BROWSER_ISLET_UI_VIEWS_SETUP_MODE_H_
#define CHROME_BROWSER_ISLET_UI_VIEWS_SETUP_MODE_H_

#include "base/memory/raw_ref.h"
#include "base/scoped_observation.h"
#include "chrome/browser/islet/state.h"

class ToolbarView;

namespace views {
class View;
}

namespace islet {

class SetupMode : public State::Observer {
 public:
  SetupMode(ToolbarView& toolbar,
            views::View& environment,
            views::View& settings,
            views::View& menu);
  ~SetupMode() override;

  // State::Observer:
  void OnIsletChanged(const Snapshot& before) override;

 private:
  void Apply();

  const raw_ref<ToolbarView> toolbar_;
  const raw_ref<views::View> environment_;
  const raw_ref<views::View> settings_;
  const raw_ref<views::View> menu_;
  base::ScopedObservation<State, State::Observer> observation_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_VIEWS_SETUP_MODE_H_
