#include "chrome/browser/islet/ui/page_handler.h"

#include <atomic>
#include <memory>
#include <optional>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/islet/address.h"
#include "chrome/browser/islet/connection.h"
#include "chrome/browser/islet/text.h"
#include "chrome/browser/islet/ui/reminders.h"
#include "chrome/browser/islet/ui/tabs.h"
#include "chrome/browser/islet/ui/views/panels.h"
#include "chrome/browser/ui/select_file_policy/chrome_select_file_policy.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "ui/gfx/geometry/size.h"
#include "ui/shell_dialogs/selected_file_info.h"

namespace islet {
namespace {

// 页面还没处理完的数据最多这么多份，每份不超过 64 KB。
constexpr int kMaxUnread = 16;
// 线程池开始任务前就占用名额，避免多个窗口同时打开大量连接。
constexpr int kMaxPipes = 128;
std::atomic<int> g_pipes{0};

// 在线程池里运行，大量输出不会占用界面线程。
class PipeHost : public mojom::Pipe {
 public:
  static void Start(mojo::PendingReceiver<mojom::Pipe> receiver,
                    mojo::PendingRemote<mojom::PipeClient> client) {
    auto host = std::make_unique<PipeHost>(std::move(client));
    PipeHost* const raw = host.get();
    raw->self_ =
        mojo::MakeSelfOwnedReceiver(std::move(host), std::move(receiver));
    raw->Open();
  }

  explicit PipeHost(mojo::PendingRemote<mojom::PipeClient> client)
      : client_(std::move(client)),
        connection_(
            base::BindRepeating(&PipeHost::OnData, base::Unretained(this)),
            base::BindOnce(&PipeHost::Close, base::Unretained(this))) {
    client_.set_disconnect_handler(
        base::BindOnce(&PipeHost::Close, base::Unretained(this)));
  }

  ~PipeHost() override { --g_pipes; }

  // mojom::Pipe:
  void Send(const std::vector<uint8_t>& bytes, SendCallback callback) override {
    connection_.Write(bytes, std::move(callback));
  }

 private:
  void Open() {
    if (connection_.Open()) {
      client_->OnOpen();
    } else {
      Close();
    }
  }

  void OnData(std::vector<uint8_t> bytes) {
    if (++unread_ == kMaxUnread) {
      connection_.SetReading(false);
    }
    client_->OnData(std::move(bytes), base::BindOnce(&PipeHost::OnRead,
                                                     base::Unretained(this)));
  }

  void OnRead() {
    if (unread_-- == kMaxUnread) {
      connection_.SetReading(true);
    }
  }

  // 已经发出的数据会先送到，页面随后看到通道关闭。
  void Close() {
    if (self_) {
      self_->Close();
    }
  }

  mojo::Remote<mojom::PipeClient> client_;
  Connection connection_;
  int unread_ = 0;
  mojo::SelfOwnedReceiverRef<mojom::Pipe> self_;
};

}  // namespace

PageHandler::PageHandler(content::WebContents& contents,
                         mojo::PendingRemote<mojom::Page> page,
                         mojo::PendingReceiver<mojom::PageHandler> receiver)
    : contents_(contents),
      page_(std::move(page)),
      receiver_(this, std::move(receiver)) {
  if (Panels* const panels = Panels::From(*contents_)) {
    panels->OnPageReady(weak_factory_.GetWeakPtr());
  }
}

PageHandler::~PageHandler() {
  if (dialog_) {
    dialog_->ListenerDestroyed();
  }
}

bool PageHandler::AskBeforeClosing() {
  if (!asks_before_closing_ || !page_.is_connected()) {
    return false;
  }
  page_->AskBeforeClosing();
  return true;
}

void PageHandler::ShowPanel(mojom::Panel panel) {
  page_->ShowPanel(panel);
}

void PageHandler::OpenPipe(mojo::PendingReceiver<mojom::Pipe> pipe,
                           mojo::PendingRemote<mojom::PipeClient> client) {
  if (++g_pipes > kMaxPipes) {
    --g_pipes;
    return;
  }
  auto runner = base::ThreadPool::CreateSequencedTaskRunner(
      {base::MayBlock(), base::TaskPriority::USER_BLOCKING,
       base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN});
  if (!runner->PostTask(
          FROM_HERE,
          base::BindOnce(&PipeHost::Start, std::move(pipe), std::move(client)))) {
    --g_pipes;
  }
}

void PageHandler::PickFolder(PickFolderCallback callback) {
  if (on_folder_) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  on_folder_ = std::move(callback);
  dialog_ = ui::SelectFileDialog::Create(
      this, std::make_unique<ChromeSelectFilePolicy>(&*contents_));
  dialog_->SelectFile(ui::SelectFileDialog::SELECT_EXISTING_FOLDER,
                      std::u16string(), base::FilePath(), nullptr, 0,
                      base::FilePath::StringType(),
                      contents_->GetTopLevelNativeWindow());
}

void PageHandler::FileSelected(const ui::SelectedFileInfo& file, int index) {
  dialog_.reset();
  std::move(on_folder_).Run(file.path().value());
}

void PageHandler::FileSelectionCanceled() {
  dialog_.reset();
  std::move(on_folder_).Run(std::nullopt);
}

void PageHandler::ShowPage(const std::string& page,
                           bool new_tab,
                           ShowPageCallback callback) {
  if (Panels* const panels = Panels::From(*contents_)) {
    std::move(callback).Run(true);
    panels->Close();
    islet::ShowPage(panels->browser(), page);
    return;
  }
  std::move(callback).Run(islet::ShowPage(*contents_, page, new_tab));
}

void PageHandler::GetReminder(const std::string& chat,
                              GetReminderCallback callback) {
  std::move(callback).Run(ReminderFor(chat));
}

void PageHandler::SetReminder(const std::string& chat,
                              mojom::Reminder mode,
                              SetReminderCallback callback) {
  SaveReminder(chat, mode, std::move(callback));
}

void PageHandler::TestReminder(bool click, TestReminderCallback callback) {
  CheckTestReminder(click, std::move(callback));
}

void PageHandler::SetAsksBeforeClosing(bool asks) {
  asks_before_closing_ = asks;
}

void PageHandler::CloseTab(bool kept) {
  asks_before_closing_ = false;
  if (Panels* const panels = Panels::InWindowOf(*contents_)) {
    panels->Notify(kept ? Text(u"会话在后台继续", u"Session keeps running in the background")
                        : Text(u"会话已结束，聊天记录还在", u"Session ended. The chat is kept"));
  }
  // 之后不能再用 `this`。
  contents_->ClosePage();
}

void PageHandler::SetPanelSize(uint32_t width, uint32_t height) {
  // 比屏幕还大的尺寸一定是页面出错了。
  constexpr uint32_t kMax = 4096;
  Panels* const panels = Panels::From(*contents_);
  if (panels && width <= kMax && height <= kMax) {
    panels->SetSize(gfx::Size(width, height));
  }
}

void PageHandler::ClosePanel() {
  if (Panels* const panels = Panels::From(*contents_)) {
    panels->Close();
  }
}

void PageHandler::RunCommand(mojom::Command command) {
  if (Panels* const panels = Panels::From(*contents_)) {
    panels->Run(command);
  }
}

}  // namespace islet
