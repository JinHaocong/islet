// 标签页关掉以后，在窗口右下角说明会话去了哪里。样式与页面里的提示相同。

#ifndef CHROME_BROWSER_ISLET_UI_VIEWS_NOTICE_H_
#define CHROME_BROWSER_ISLET_UI_VIEWS_NOTICE_H_

#include <memory>
#include <string>

#include "base/timer/timer.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"
#include "ui/views/widget/widget.h"

class BrowserView;

namespace islet {

class Notice {
 public:
  Notice(BrowserView& browser_view, const std::u16string& text);
  ~Notice();

 private:
  void OnTime();
  void Close();

  std::unique_ptr<views::BubbleDialogDelegate> bubble_;
  std::unique_ptr<views::Widget> widget_;
  base::OneShotTimer timer_;
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_VIEWS_NOTICE_H_
