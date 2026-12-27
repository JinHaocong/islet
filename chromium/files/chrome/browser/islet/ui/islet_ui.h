// `chrome://islet`：新标签页、Claude 会话、设置和首次设置。

#ifndef CHROME_BROWSER_ISLET_UI_ISLET_UI_H_
#define CHROME_BROWSER_ISLET_UI_ISLET_UI_H_

#include <memory>

#include "chrome/browser/islet/address.h"
#include "chrome/browser/islet/page.mojom.h"
#include "content/public/browser/webui_config.h"
#include "content/public/common/url_constants.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "ui/webui/mojo_web_ui_controller.h"

namespace islet {

class IsletUI;
class PageHandler;

class IsletUIConfig : public content::DefaultWebUIConfig<IsletUI> {
 public:
  IsletUIConfig() : DefaultWebUIConfig(content::kChromeUIScheme, kHost) {}
};

class IsletUI : public ui::MojoWebUIController,
                public mojom::PageHandlerFactory {
 public:
  explicit IsletUI(content::WebUI* web_ui);
  ~IsletUI() override;

  void BindInterface(
      mojo::PendingReceiver<mojom::PageHandlerFactory> receiver);

  bool AskBeforeClosing();

 private:
  // mojom::PageHandlerFactory:
  void CreatePageHandler(
      mojo::PendingRemote<mojom::Page> page,
      mojo::PendingReceiver<mojom::PageHandler> handler) override;

  std::unique_ptr<PageHandler> handler_;
  mojo::Receiver<mojom::PageHandlerFactory> factory_{this};

  WEB_UI_CONTROLLER_TYPE_DECL();
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_ISLET_UI_H_
