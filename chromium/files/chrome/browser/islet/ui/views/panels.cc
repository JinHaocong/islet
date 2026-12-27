#include "chrome/browser/islet/ui/views/panels.h"

#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/islet/address.h"
#include "chrome/browser/islet/ui/page_handler.h"
#include "chrome/browser/islet/ui/views/environment_button.h"
#include "chrome/browser/islet/ui/views/notice.h"
#include "chrome/browser/islet/ui/views/quit.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/view_ids.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/toolbar/toolbar_view.h"
#include "components/tabs/public/tab_interface.h"
#include "components/zoom/zoom_controller.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/base/page_transition_types.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/animation/ink_drop.h"
#include "ui/views/bubble/bubble_border.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/view_utils.h"

namespace islet {
namespace {

// 环境浮层与主菜单共用工具栏右侧的锚点。
constexpr int kRightMargin = 16;
constexpr int kTopMargin = 3;
constexpr int kCornerRadius = 17;
constexpr base::TimeDelta kSameClick = base::Milliseconds(250);
constexpr base::TimeDelta kLoadTimeout = base::Seconds(3);

const char kOwnerKey = 0;

struct Owner : public base::SupportsUserData::Data {
  explicit Owner(Panels& panels) : panels(panels) {}
  const raw_ref<Panels> panels;
};

}  // namespace

Panels::Panels(BrowserView& browser_view) : browser_view_(browser_view) {}

Panels::~Panels() {
  Close();
  Discard();
}

// static
Panels* Panels::From(content::WebContents& contents) {
  auto* const owner = static_cast<Owner*>(contents.GetUserData(&kOwnerKey));
  return owner ? &*owner->panels : nullptr;
}

// static
Panels* Panels::InWindowOf(content::WebContents& tab) {
  tabs::TabInterface* const found =
      tabs::TabInterface::MaybeGetFromContents(&tab);
  BrowserView* const view = found ? BrowserView::GetBrowserViewForBrowser(
                                        found->GetBrowserWindowInterface())
                                  : nullptr;
  return view && view->toolbar() ? view->toolbar()->islet_panels() : nullptr;
}

void Panels::Notify(const std::u16string& text) {
  notice_ = std::make_unique<Notice>(*browser_view_, text);
}

BrowserWindowInterface& Panels::browser() {
  return *browser_view_->browser();
}

void Panels::Prepare() {
  if (contents_) {
    return;
  }
  content::WebContents::CreateParams params(browser().GetProfile());
  params.initially_hidden = true;
  contents_ = content::WebContents::Create(params);
  contents_->SetDelegate(this);
  contents_->SetUserData(&kOwnerKey, std::make_unique<Owner>(*this));
  contents_->SetIgnoreZoomGestures(true);
  // 在设置页放大文字时，弹出的内容大小不变。
  zoom::ZoomController::CreateForWebContents(contents_.get())
      ->SetZoomMode(zoom::ZoomController::ZOOM_MODE_DISABLED);
  Observe(contents_.get());
  contents_->GetController().LoadURL(PageUrl("panel"), content::Referrer(),
                                     ui::PAGE_TRANSITION_AUTO_TOPLEVEL,
                                     std::string());
}

void Panels::Toggle(mojom::Panel panel) {
  if (wanted_ == panel) {
    Close();
    return;
  }
  if (closed_ == panel && base::TimeTicks::Now() - closed_at_ < kSameClick) {
    closed_.reset();
    return;
  }
  Show(panel);
}

void Panels::Show(mojom::Panel panel) {
  if (wanted_ == panel) {
    return;
  }
  Close();
  Prepare();
  wanted_ = panel;
  not_ready_.Start(FROM_HERE, kLoadTimeout, this, &Panels::OnNotReady);
  if (page_) {
    page_->ShowPanel(panel);
  }
}

void Panels::Close() {
  not_ready_.Stop();
  if (bubble_widget_) {
    // 同步调用 `OnBubbleClosed`。
    bubble_widget_->CloseWithReason(views::Widget::ClosedReason::kUnspecified);
    return;
  }
  wanted_.reset();
  if (std::exchange(open_, false)) {
    window_.Reset();
    views::WebView* const view = web_view_;
    Detach();
    browser_view_->RemoveChildViewT(view);
  }
}

void Panels::OnPageReady(base::WeakPtr<PageHandler> page) {
  page_ = std::move(page);
  if (wanted_) {
    page_->ShowPanel(*wanted_);
  }
}

void Panels::SetSize(const gfx::Size& size) {
  if (!wanted_ || size.IsEmpty()) {
    return;
  }
  not_ready_.Stop();
  if (open_) {
    if (bubble_) {
      web_view_->SetPreferredSize(size);
    }
    return;
  }
  open_ = true;
  if (wanted_ == mojom::Panel::kQuit) {
    OpenQuestion();
  } else {
    OpenBubble(size);
  }
  contents_->Focus();
}

void Panels::Run(mojom::Command command) {
  Close();
  const auto run = [this](int id) { chrome::ExecuteCommand(&browser(), id); };
  switch (command) {
    case mojom::Command::kNewTab:
      return run(IDC_NEW_TAB);
    case mojom::Command::kNewClaude:
      return run(IDC_ISLET_NEW_CLAUDE);
    case mojom::Command::kHistory:
      return run(IDC_SHOW_HISTORY);
    case mojom::Command::kDownloads:
      return run(IDC_SHOW_DOWNLOADS);
    case mojom::Command::kBookmarks:
      return run(IDC_SHOW_BOOKMARK_MANAGER);
    case mojom::Command::kExtensions:
      return run(IDC_MANAGE_EXTENSIONS);
    case mojom::Command::kAskToQuit:
      return Show(mojom::Panel::kQuit);
    case mojom::Command::kQuit:
      return Quit();
  }
}

void Panels::OpenBubble(const gfx::Size& size) {
  const gfx::Rect toolbar = browser_view_->toolbar()->GetBoundsInScreen();
  bubble_ = std::make_unique<views::BubbleDialogDelegate>(
      static_cast<views::View*>(nullptr), views::BubbleBorder::TOP_RIGHT,
      views::BubbleBorder::STANDARD_SHADOW, /*autosize=*/true);
  bubble_->set_shadow_config(
      {.shadow_type = views::BubbleBorder::STANDARD_SHADOW,
       .elevation = views::BubbleBorder::kIsletElevation});
  bubble_->set_border_style({.draw_border_stroke = true});
  bubble_->set_parent_window(browser_view_->GetWidget()->GetNativeView());
  bubble_->SetAnchorRect(gfx::Rect(toolbar.right() - kRightMargin,
                                   toolbar.bottom() + kTopMargin, 0, 0));
  bubble_->SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
  bubble_->SetShowCloseButton(false);
  bubble_->set_margins(gfx::Insets());
  bubble_->set_corner_radius(kCornerRadius);
  web_view_ = bubble_->SetContentsView(
      std::make_unique<views::WebView>(browser().GetProfile()));
  web_view_->SetPreferredSize(size);
  web_view_->SetWebContents(contents_.get());
  bubble_widget_ = views::BubbleDialogDelegate::CreateBubble(
      bubble_.get(),
      base::BindOnce(&Panels::OnBubbleClosed, base::Unretained(this)));
  web_view_->holder()->SetNativeViewCornerRadii(
      gfx::RoundedCornersF(kCornerRadius));
  contents_->WasShown();
  bubble_widget_->Show();
  MarkPanelButton(true);
}

void Panels::OnBubbleClosed(views::Widget::ClosedReason reason) {
  MarkPanelButton(false);
  Detach();
  closed_ = std::exchange(wanted_, std::nullopt);
  closed_at_ = base::TimeTicks::Now();
  open_ = false;
  // 失去焦点而关上时，浮层自己还在处理这次通知，等它处理完再销毁。
  auto runner = base::SequencedTaskRunner::GetCurrentDefault();
  runner->DeleteSoon(FROM_HERE, std::move(bubble_widget_));
  runner->DeleteSoon(FROM_HERE, std::move(bubble_));
}

void Panels::MarkPanelButton(bool open) {
  if (wanted_ == mojom::Panel::kEnvironment) {
    for (views::View* child : browser_view_->toolbar()->children()) {
      if (auto* const button = views::AsViewClass<EnvironmentButton>(child)) {
        button->SetPanelOpen(open);
        break;
      }
    }
    return;
  }
  views::View* const button =
      browser_view_->toolbar()->GetViewByID(VIEW_ID_APP_MENU);
  if (!button || wanted_ != mojom::Panel::kMenu) {
    return;
  }
  views::InkDrop::Get(button)->AnimateToState(
      open ? views::InkDropState::ACTIVATED : views::InkDropState::DEACTIVATED,
      nullptr);
  if (open) {
    button->GetViewAccessibility().SetIsExpanded();
  } else {
    button->GetViewAccessibility().SetIsCollapsed();
  }
}

void Panels::OpenQuestion() {
  // 只有遮罩和弹窗有颜色，其余部分能看到后面的窗口。
  contents_->SetPageBaseBackgroundColor(SK_ColorTRANSPARENT);
  web_view_ = browser_view_->AddChildView(
      std::make_unique<views::WebView>(browser().GetProfile()));
  web_view_->SetProperty(views::kViewIgnoredByLayoutKey, true);
  web_view_->SetBoundsRect(browser_view_->GetLocalBounds());
  web_view_->SetWebContents(contents_.get());
  if (content::RenderWidgetHostView* const view =
          contents_->GetRenderWidgetHostView()) {
    view->SetBackgroundColor(SK_ColorTRANSPARENT);
  }
  window_.Observe(&*browser_view_);
  contents_->WasShown();
}

void Panels::Detach() {
  if (views::WebView* const view = std::exchange(web_view_, nullptr)) {
    view->SetWebContents(nullptr);
    contents_->WasHidden();
    contents_->SetPageBaseBackgroundColor(std::nullopt);
  }
}

void Panels::OnNotReady() {
  // 页面打不开时也要能退出，会话留在后台。
  const bool quitting = wanted_ == mojom::Panel::kQuit;
  Close();
  Discard();
  if (quitting) {
    Quit();
  }
}

void Panels::Discard() {
  Observe(nullptr);
  page_.reset();
  contents_.reset();
}

bool Panels::HandleContextMenu(content::RenderFrameHost& frame,
                               const content::ContextMenuParams& params) {
  return true;
}

bool Panels::HandleKeyboardEvent(content::WebContents* source,
                                 const input::NativeWebKeyboardEvent& event) {
  return web_view_ &&
         keyboard_.HandleKeyboardEvent(event, web_view_->GetFocusManager());
}

void Panels::PrimaryMainFrameRenderProcessGone(base::TerminationStatus status) {
  Close();
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&Panels::Discard, weak_factory_.GetWeakPtr()));
}

void Panels::OnViewBoundsChanged(views::View* view) {
  if (web_view_) {
    web_view_->SetBoundsRect(browser_view_->GetLocalBounds());
  }
}

void Panels::OnViewIsDeleting(views::View* view) {
  window_.Reset();
}

}  // namespace islet
