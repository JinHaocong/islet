// 地址栏右边的环境按钮：显示端口、城市和时间，点开是环境浮层。

#ifndef CHROME_BROWSER_ISLET_UI_VIEWS_ENVIRONMENT_BUTTON_H_
#define CHROME_BROWSER_ISLET_UI_VIEWS_ENVIRONMENT_BUTTON_H_

#include "base/memory/raw_ptr.h"
#include "base/memory/raw_ref.h"
#include "base/scoped_observation.h"
#include "base/timer/wall_clock_timer.h"
#include "chrome/browser/islet/state.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/controls/button/button.h"
#include "ui/views/widget/widget_observer.h"

namespace views {
class ImageView;
class Label;
}  // namespace views

namespace islet {

class Panels;

class EnvironmentButton : public views::Button,
                          public State::Observer,
                          public views::WidgetObserver {
  METADATA_HEADER(EnvironmentButton, views::Button)

 public:
  explicit EnvironmentButton(Panels& panels);
  ~EnvironmentButton() override;

  void SetPanelOpen(bool open);

  // views::Button:
  void AddedToWidget() override;
  void RemovedFromWidget() override;
  void OnMouseEntered(const ui::MouseEvent& event) override;
  void OnThemeChanged() override;
  void StateChanged(ButtonState old_state) override;

  // State::Observer:
  void OnIsletChanged(const Snapshot& before) override;

  // views::WidgetObserver:
  void OnWidgetBoundsChanged(views::Widget* window,
                             const gfx::Rect& bounds) override;

 private:
  void Update();
  void UpdateColors();
  void UpdateBackground();

  const raw_ref<Panels> panels_;
  // 窗口较窄时不显示时间。
  bool compact_ = false;
  bool broken_ = false;
  bool verified_ = false;
  bool panel_open_ = false;
  raw_ptr<views::View> dot_;
  raw_ptr<views::Label> state_;
  raw_ptr<views::View> separator_;
  raw_ptr<views::Label> time_;
  raw_ptr<views::ImageView> arrow_;
  // 每到整分更新时间，电脑睡眠后唤醒也会马上更新。
  base::WallClockTimer minute_;
  base::ScopedObservation<State, State::Observer> observation_{this};
  base::ScopedObservation<views::Widget, views::WidgetObserver> window_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_VIEWS_ENVIRONMENT_BUTTON_H_
