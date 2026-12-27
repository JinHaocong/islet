#include "chrome/browser/islet/ui/views/environment_button.h"

#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/islet/text.h"
#include "chrome/browser/islet/ui/fonts.h"
#include "chrome/browser/islet/ui/views/panels.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "components/vector_icons/vector_icons.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/color/islet_palette.h"
#include "ui/gfx/color_utils.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/controls/button/button_controller.h"
#include "ui/views/controls/focus_ring.h"
#include "ui/views/controls/highlight_path_generator.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/widget/widget.h"

namespace islet {
namespace {

constexpr int kHeight = 31;
constexpr int kCornerRadius = 8;
constexpr int kDotSize = 7;
constexpr int kFontSize = 12;
constexpr int kCompactWindow = 930;

std::unique_ptr<views::Label> CreateText(gfx::Font::Weight weight) {
  auto label = std::make_unique<views::Label>(
      std::u16string(), views::Label::CustomFont{FrameFont(kFontSize, weight)});
  label->SetAutoColorReadabilityEnabled(false);
  label->SetCanProcessEventsWithinSubtree(false);
  return label;
}

}  // namespace

EnvironmentButton::EnvironmentButton(Panels& panels)
    : views::Button(base::BindRepeating(&Panels::Toggle,
                                        base::Unretained(&panels),
                                        mojom::Panel::kEnvironment)),
      panels_(panels) {
  // 按下时就打开，与菜单按钮相同。
  button_controller()->set_notify_action(
      views::ButtonController::NotifyAction::kOnPress);
  auto* const layout = SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal, gfx::Insets::VH(0, 8), 9));
  layout->set_cross_axis_alignment(views::LayoutAlignment::kCenter);
  layout->set_minimum_cross_axis_size(kHeight);

  dot_ = AddChildView(std::make_unique<views::View>());
  dot_->SetPreferredSize(gfx::Size(kDotSize, kDotSize));
  dot_->SetCanProcessEventsWithinSubtree(false);
  state_ = AddChildView(CreateText(gfx::Font::Weight::MEDIUM));
  separator_ = AddChildView(std::make_unique<views::View>());
  separator_->SetPreferredSize(gfx::Size(1, 12));
  separator_->SetCanProcessEventsWithinSubtree(false);
  time_ = AddChildView(CreateText(gfx::Font::Weight::MEDIUM));

  arrow_ = AddChildView(std::make_unique<views::ImageView>());
  arrow_->SetCanProcessEventsWithinSubtree(false);
  arrow_->GetViewAccessibility().SetIsIgnored(true);
  views::InstallRoundRectHighlightPathGenerator(this, gfx::Insets(),
                                                kCornerRadius);
  views::FocusRing::Get(this)->SetColorId(ui::kColorFocusableBorderFocused);
  GetViewAccessibility().SetHasPopup(ax::mojom::HasPopup::kDialog);
  GetViewAccessibility().SetIsCollapsed();
  observation_.Observe(&State::Get());
  Update();
}

EnvironmentButton::~EnvironmentButton() = default;

void EnvironmentButton::AddedToWidget() {
  views::Button::AddedToWidget();
  window_.Observe(GetWidget());
  OnWidgetBoundsChanged(GetWidget(), GetWidget()->GetWindowBoundsInScreen());
}

void EnvironmentButton::RemovedFromWidget() {
  window_.Reset();
  views::Button::RemovedFromWidget();
}

void EnvironmentButton::OnMouseEntered(const ui::MouseEvent& event) {
  views::Button::OnMouseEntered(event);
  panels_->Prepare();
}

void EnvironmentButton::OnWidgetBoundsChanged(views::Widget* window,
                                              const gfx::Rect& bounds) {
  const bool compact = bounds.width() <= kCompactWindow;
  if (compact_ != compact) {
    compact_ = compact;
    Update();
  }
}

void EnvironmentButton::SetPanelOpen(bool open) {
  panel_open_ = open;
  if (open) {
    GetViewAccessibility().SetIsExpanded();
  } else {
    GetViewAccessibility().SetIsCollapsed();
  }
  UpdateBackground();
}

void EnvironmentButton::StateChanged(ButtonState old_state) {
  views::Button::StateChanged(old_state);
  UpdateBackground();
}

void EnvironmentButton::OnThemeChanged() {
  views::Button::OnThemeChanged();
  UpdateColors();
}

void EnvironmentButton::OnIsletChanged(const Snapshot& before) {
  Update();
}

void EnvironmentButton::Update() {
  const Snapshot& now = State::Get().now();
  const std::string timezone = State::Get().timezone();
  std::u16string text;
  const bool synced = now.sync == Sync::kReady;
  std::u16string details;
  if (now.sync == Sync::kInvalid) {
    text = Text(u"配置异常", u"Invalid settings");
    details = Text(u"外部请求已暂停，请修复配置文件。",
                   u"External requests paused. Repair the settings file.");
  } else if (!synced) {
    text = now.sync == Sync::kPending ? Text(u"正在同步", u"Syncing")
                                     : Text(u"后台失联", u"Service offline");
    details = now.config.port ? Text(u"仍使用上次确认的端口 ", u"Last confirmed port ") +
                                    base::NumberToString16(now.config.port)
                              : Text(u"外部请求已暂停", u"External requests paused");
  } else if (!now.online) {
    text = Text(u"端口断开", u"Port down");
  } else if (now.proxy_usable == false) {
    text = Text(u"代理测试失败", u"Proxy test failed");
  } else if (now.check_failed) {
    text = Text(u"隔离未生效", u"Not isolated");
  } else {
    text = base::StrCat(
        {Text(u"端口 ", u"Port "), base::NumberToString16(now.config.port)});
  }
  const base::Time time = base::Time::Now();
  const std::u16string place =
      base::StrCat({CityName(timezone), u" ", TimeIn(timezone, time)});
  broken_ = now.sync == Sync::kInvalid ||
            (synced && (!now.online || now.check_failed || now.proxy_usable == false));
  verified_ = synced && !broken_ && now.proxy_usable == true;
  if (synced) {
    details = now.online ? Text(u"后台已同步 · 端口已监听", u"Synced · Port listening")
                         : Text(u"后台已同步 · 端口未监听", u"Synced · Port unavailable");
    if (now.proxy_usable.has_value()) {
      details += *now.proxy_usable ? Text(u" · 代理测试通过 ", u" · Proxy test passed ")
                                   : Text(u" · 代理测试失败 ", u" · Proxy test failed ");
      details += TimeIn(timezone, now.proxy_tested_at);
    } else {
      details += Text(u" · 代理未测试", u" · Proxy not tested");
    }
  }
  state_->SetText(text);
  time_->SetText(place);
  separator_->SetVisible(synced && !broken_ && !compact_);
  time_->SetVisible(synced && !broken_ && !compact_);
  GetViewAccessibility().SetName(
      base::StrCat({Text(u"当前环境", u"Environment"), u" ", text, u" · ", details}));
  SetTooltipText(base::StrCat({text, u" · ", place, u"\n", details}));
  UpdateColors();
  PreferredSizeChanged();

  const base::Time midnight = time.UTCMidnight();
  const base::TimeDelta passed = (time - midnight) % base::Minutes(1);
  minute_.Start(
      FROM_HERE, time - passed + base::Minutes(1),
      base::BindOnce(&EnvironmentButton::Update, base::Unretained(this)));
}

void EnvironmentButton::UpdateColors() {
  if (!GetColorProvider()) {
    return;
  }
  const ui::IsletPalette& c = ui::GetIsletPalette(
      color_utils::IsDark(GetColorProvider()->GetColor(kColorToolbar)));
  dot_->SetBackground(views::CreateRoundedRectBackground(
      broken_ ? c.danger : (verified_ ? c.success : c.muted), kDotSize / 2.0f));
  separator_->SetBackground(views::CreateSolidBackground(c.line));
  state_->SetEnabledColor(broken_ ? c.danger : c.ink);
  time_->SetEnabledColor(c.ink);
  arrow_->SetImage(ui::ImageModel::FromVectorIcon(
      vector_icons::kKeyboardArrowDownIcon, broken_ ? c.danger : c.muted, 13));
  UpdateBackground();
}

void EnvironmentButton::UpdateBackground() {
  if (!GetColorProvider()) {
    return;
  }
  const ui::IsletPalette& c = ui::GetIsletPalette(
      color_utils::IsDark(GetColorProvider()->GetColor(kColorToolbar)));
  const bool active =
      panel_open_ || GetState() == STATE_HOVERED || GetState() == STATE_PRESSED;
  if (!active && !broken_) {
    SetBackground(nullptr);
    return;
  }
  SetBackground(views::CreateRoundedRectBackground(
      broken_ ? c.danger_soft : c.tint_soft, kCornerRadius));
}

BEGIN_METADATA(EnvironmentButton)
END_METADATA

}  // namespace islet
