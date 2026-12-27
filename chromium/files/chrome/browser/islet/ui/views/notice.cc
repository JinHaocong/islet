#include "chrome/browser/islet/ui/views/notice.h"

#include <algorithm>

#include "base/functional/bind.h"
#include "chrome/app/vector_icons/vector_icons.h"
#include "chrome/browser/islet/text.h"
#include "chrome/browser/islet/ui/fonts.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "components/vector_icons/vector_icons.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/models/image_model.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/native_theme/native_theme.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "ui/views/bubble/bubble_border.h"
#include "ui/views/controls/button/image_button.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/view_class_properties.h"

namespace islet {
namespace {

// 以下数值来自稿件的 .nfc-v2-toast。
constexpr int kWidth = 400;
constexpr int kRightMargin = 20;
constexpr int kBottomMargin = 22;
constexpr int kCornerRadius = 12;
constexpr base::TimeDelta kDuration = base::Seconds(6);
constexpr base::TimeDelta kCheckAgain = base::Seconds(1);

struct Colors {
  SkColor background;
  SkColor border;
  SkColor text;
};
constexpr Colors kLight = {SkColorSetRGB(0xF5, 0xF5, 0xF3),
                           SkColorSetRGB(0xEA, 0xEA, 0xE7),
                           SkColorSetRGB(0x49, 0x49, 0x45)};
constexpr Colors kDark = {SkColorSetRGB(0x32, 0x32, 0x30),
                          SkColorSetRGB(0x55, 0x55, 0x4F),
                          SkColorSetRGB(0xF0, 0xF0, 0xEB)};

}  // namespace

Notice::Notice(BrowserView& browser_view, const std::u16string& text) {
  views::Widget* const window = browser_view.GetWidget();
  const Colors& colors =
      window->GetColorMode() == ui::ColorProviderKey::ColorMode::kDark ? kDark
                                                                       : kLight;
  const gfx::Rect area = browser_view.GetBoundsInScreen();
  const int width = std::min(kWidth, area.width() - 24);

  auto contents = std::make_unique<views::View>();
  auto* const layout =
      contents->SetLayoutManager(std::make_unique<views::BoxLayout>(
          views::BoxLayout::Orientation::kHorizontal, gfx::Insets::VH(13, 14),
          10));
  layout->set_cross_axis_alignment(views::LayoutAlignment::kStart);
  contents->SetBackground(
      views::CreateRoundedRectBackground(colors.background, kCornerRadius));
  contents->SetBorder(
      views::CreateRoundedRectBorder(1, kCornerRadius, colors.border));

  auto* const icon =
      contents->AddChildView(std::make_unique<views::ImageView>());
  icon->SetImage(ui::ImageModel::FromVectorIcon(
      vector_icons::kInfoOutlineOldIcon, colors.text, 19));
  icon->SetProperty(views::kMarginsKey, gfx::Insets::TLBR(1, 0, 0, 0));

  auto* const label = contents->AddChildView(std::make_unique<views::Label>(
      text, views::Label::CustomFont{
                FrameFont(12, gfx::Font::Weight::MEDIUM)}));
  label->SetEnabledColor(colors.text);
  label->SetBackgroundColor(colors.background);
  label->SetMultiLine(true);
  label->SetLineHeight(19);
  label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  layout->SetFlexForView(label, 1);

  auto* const close = contents->AddChildView(
      std::make_unique<views::ImageButton>(
          base::BindRepeating(&Notice::Close, base::Unretained(this))));
  close->SetPreferredSize(gfx::Size(26, 26));
  close->SetImageHorizontalAlignment(views::ImageButton::ALIGN_CENTER);
  close->SetImageVerticalAlignment(views::ImageButton::ALIGN_MIDDLE);
  close->SetImageModel(views::Button::STATE_NORMAL,
                       ui::ImageModel::FromVectorIcon(
                           kCloseTabChromeRefreshOldIcon, colors.text, 17));
  close->GetViewAccessibility().SetName(Text(u"关闭通知", u"Dismiss"));
  contents->SetPreferredSize(
      gfx::Size(width, contents->GetHeightForWidth(width)));

  bubble_ = std::make_unique<views::BubbleDialogDelegate>(
      static_cast<views::View*>(nullptr), views::BubbleBorder::BOTTOM_RIGHT,
      views::BubbleBorder::STANDARD_SHADOW);
  bubble_->set_shadow_config(
      {.shadow_type = views::BubbleBorder::STANDARD_SHADOW,
       .elevation = views::BubbleBorder::kIsletElevation});
  bubble_->set_parent_window(window->GetNativeView());
  bubble_->SetAnchorRect(gfx::Rect(area.right() - kRightMargin,
                                   area.bottom() - kBottomMargin, 0, 0));
  bubble_->SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
  bubble_->SetShowCloseButton(false);
  bubble_->SetBackgroundColor(colors.background);
  bubble_->set_margins(gfx::Insets());
  bubble_->set_corner_radius(kCornerRadius);
  // 只是告诉一声，不抢键盘。
  bubble_->SetCanActivate(false);
  bubble_->set_close_on_deactivate(false);
  bubble_->SetAccessibleWindowRole(ax::mojom::Role::kAlert);
  bubble_->SetAccessibleTitle(text);
  bubble_->SetContentsView(std::move(contents));
  widget_ = views::BubbleDialogDelegate::CreateBubble(
      bubble_.get(), base::DoNothing());
  widget_->ShowInactive();
  timer_.Start(FROM_HERE, kDuration, this, &Notice::OnTime);
}

Notice::~Notice() = default;

void Notice::OnTime() {
  // 鼠标停在上面时不收起。
  if (widget_->GetContentsView()->IsMouseHovered()) {
    timer_.Start(FROM_HERE, kCheckAgain, this, &Notice::OnTime);
    return;
  }
  Close();
}

void Notice::Close() {
  timer_.Stop();
  widget_->Hide();
}

}  // namespace islet
