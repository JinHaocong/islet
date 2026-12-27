// 页面能调用的功能：连接后台、选择文件夹、切换标签页和关闭前询问。

#ifndef CHROME_BROWSER_ISLET_UI_PAGE_HANDLER_H_
#define CHROME_BROWSER_ISLET_UI_PAGE_HANDLER_H_

#include <string>

#include "base/files/file_path.h"
#include "base/memory/raw_ref.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/islet/page.mojom.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "ui/shell_dialogs/select_file_dialog.h"

namespace content {
class WebContents;
}

namespace islet {

class PageHandler : public mojom::PageHandler,
                    public ui::SelectFileDialog::Listener {
 public:
  PageHandler(content::WebContents& contents,
              mojo::PendingRemote<mojom::Page> page,
              mojo::PendingReceiver<mojom::PageHandler> receiver);
  ~PageHandler() override;

  // 需要询问时让页面显示询问，并返回真。
  bool AskBeforeClosing();
  void ShowPanel(mojom::Panel panel);

  // mojom::PageHandler:
  void OpenPipe(mojo::PendingReceiver<mojom::Pipe> pipe,
                mojo::PendingRemote<mojom::PipeClient> client) override;
  void PickFolder(PickFolderCallback callback) override;
  void ShowPage(const std::string& page,
                bool new_tab,
                ShowPageCallback callback) override;
  void GetReminder(const std::string& chat, GetReminderCallback callback) override;
  void SetReminder(const std::string& chat,
                   mojom::Reminder mode,
                   SetReminderCallback callback) override;
  void TestReminder(bool click, TestReminderCallback callback) override;
  void SetAsksBeforeClosing(bool asks) override;
  void CloseTab(bool kept) override;
  void SetPanelSize(uint32_t width, uint32_t height) override;
  void ClosePanel() override;
  void RunCommand(mojom::Command command) override;

  // ui::SelectFileDialog::Listener:
  void FileSelected(const ui::SelectedFileInfo& file, int index) override;
  void FileSelectionCanceled() override;

 private:
  const raw_ref<content::WebContents> contents_;
  mojo::Remote<mojom::Page> page_;
  mojo::Receiver<mojom::PageHandler> receiver_;
  bool asks_before_closing_ = false;
  scoped_refptr<ui::SelectFileDialog> dialog_;
  PickFolderCallback on_folder_;
  base::WeakPtrFactory<PageHandler> weak_factory_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_PAGE_HANDLER_H_
