// 环境浮层、主菜单和退出前的询问。内容都由 `chrome://islet/panel` 页面显示，
// 直接使用稿件的组件，这里只负责窗口的位置和开关。

#ifndef CHROME_BROWSER_ISLET_UI_VIEWS_PANELS_H_
#define CHROME_BROWSER_ISLET_UI_VIEWS_PANELS_H_

#include <memory>
#include <optional>

#include "base/memory/raw_ptr.h"
#include "base/memory/raw_ref.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/islet/page.mojom-shared.h"
#include "content/public/browser/web_contents_delegate.h"
#include "content/public/browser/web_contents_observer.h"
#include "ui/gfx/geometry/size.h"
#include "ui/views/controls/webview/unhandled_keyboard_event_handler.h"
#include "ui/views/view_observer.h"
#include "ui/views/widget/widget.h"

class BrowserView;
class BrowserWindowInterface;

namespace content {
class WebContents;
}

namespace views {
class BubbleDialogDelegate;
class WebView;
}  // namespace views

namespace islet {

class Notice;
class PageHandler;

// 每个窗口一个，随工具栏创建和销毁。
class Panels : public content::WebContentsDelegate,
               public content::WebContentsObserver,
               public views::ViewObserver {
 public:
  explicit Panels(BrowserView& browser_view);
  ~Panels() override;

  // `contents` 是弹出的内容时返回所在窗口的，普通标签页返回空。
  static Panels* From(content::WebContents& contents);

  // 标签页所在窗口的。没有工具栏的小窗口返回空。
  static Panels* InWindowOf(content::WebContents& tab);

  // 在窗口右下角显示一句话。
  void Notify(const std::u16string& text);

  // 提前加载页面，鼠标移到按钮上时调用，点开时就不用等。
  void Prepare();
  // 已经打开时关上。
  void Toggle(mojom::Panel panel);
  void Show(mojom::Panel panel);
  void Close();

  // 以下由页面调用。
  void OnPageReady(base::WeakPtr<PageHandler> page);
  void SetSize(const gfx::Size& size);
  void Run(mojom::Command command);

  BrowserWindowInterface& browser();

 private:
  void OpenBubble(const gfx::Size& size);
  void OpenQuestion();
  void OnBubbleClosed(views::Widget::ClosedReason reason);
  void OnNotReady();
  // 浮层打开时，对应的工具栏按钮保持选中。
  void MarkPanelButton(bool open);
  void Discard();
  void Detach();

  // content::WebContentsDelegate:
  bool HandleContextMenu(content::RenderFrameHost& frame,
                         const content::ContextMenuParams& params) override;
  bool HandleKeyboardEvent(content::WebContents* source,
                           const input::NativeWebKeyboardEvent& event) override;

  // content::WebContentsObserver:
  void PrimaryMainFrameRenderProcessGone(
      base::TerminationStatus status) override;

  // views::ViewObserver:
  void OnViewBoundsChanged(views::View* view) override;
  void OnViewIsDeleting(views::View* view) override;

  const raw_ref<BrowserView> browser_view_;
  std::unique_ptr<content::WebContents> contents_;
  base::WeakPtr<PageHandler> page_;

  // 要显示的内容。页面画好以后才真正打开。
  std::optional<mojom::Panel> wanted_;
  bool open_ = false;
  // 点按钮时，浮层会先因为失去焦点而关上，不能又被这次点击打开。
  std::optional<mojom::Panel> closed_;
  base::TimeTicks closed_at_;
  base::OneShotTimer not_ready_;

  std::unique_ptr<Notice> notice_;
  std::unique_ptr<views::BubbleDialogDelegate> bubble_;
  std::unique_ptr<views::Widget> bubble_widget_;
  raw_ptr<views::WebView> web_view_ = nullptr;
  // 退出询问盖住整个窗口，跟着窗口改变大小。
  base::ScopedObservation<views::View, views::ViewObserver> window_{this};
  views::UnhandledKeyboardEventHandler keyboard_;
  base::WeakPtrFactory<Panels> weak_factory_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_VIEWS_PANELS_H_
