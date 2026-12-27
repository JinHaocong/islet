#include "chrome/browser/islet/ui/islet_ui.h"

#include <string>
#include <utility>

#include "base/apple/bundle_locations.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/memory/ref_counted_memory.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/islet/ui/page_handler.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_data_source.h"

namespace islet {
namespace {

// 页面文件在应用包里，由 `scripts/bundle.sh` 放进去，受应用签名保护。
scoped_refptr<base::RefCountedMemory> ReadPage(const std::string& request) {
  const base::FilePath root = base::apple::OuterBundlePath()
                                  .Append("Contents")
                                  .Append("Resources")
                                  .Append("ui");
  base::FilePath file(request.substr(0, request.find_first_of("?#")));
  // 只有编译出来的脚本、样式和字体有扩展名，其余地址都由同一个页面处理。
  if (file.FinalExtension().empty() || file.IsAbsolute() ||
      file.ReferencesParent()) {
    file = base::FilePath("index.html");
  }
  std::string text;
  base::ReadFileToString(root.Append(file), &text);
  return base::MakeRefCounted<base::RefCountedString>(std::move(text));
}

}  // namespace

IsletUI::IsletUI(content::WebUI* web_ui)
    : ui::MojoWebUIController(web_ui) {
  content::WebUIDataSource* const source =
      content::WebUIDataSource::CreateAndAdd(Profile::FromWebUI(web_ui), kHost);
  // xterm.js 会生成样式，React 会直接写入图标，这两种写法都不符合默认的限制。
  // 页面不加载外部内容，脚本仍然只能来自应用自己。
  source->DisableTrustedTypesCSP();
  source->SetRequestFilter(
      base::BindRepeating([](const std::string&) { return true; }),
      base::BindRepeating([](const std::string& path,
                             content::WebUIDataSource::GotDataCallback done) {
        base::ThreadPool::PostTaskAndReplyWithResult(
            FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
            base::BindOnce(&ReadPage, path), std::move(done));
      }));
}

IsletUI::~IsletUI() = default;

WEB_UI_CONTROLLER_TYPE_IMPL(IsletUI)

void IsletUI::BindInterface(
    mojo::PendingReceiver<mojom::PageHandlerFactory> receiver) {
  factory_.reset();
  factory_.Bind(std::move(receiver));
}

bool IsletUI::AskBeforeClosing() {
  return handler_ && handler_->AskBeforeClosing();
}

void IsletUI::CreatePageHandler(
    mojo::PendingRemote<mojom::Page> page,
    mojo::PendingReceiver<mojom::PageHandler> handler) {
  handler_ = std::make_unique<PageHandler>(*web_ui()->GetWebContents(),
                                           std::move(page), std::move(handler));
}

}  // namespace islet
