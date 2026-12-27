#include "chrome/browser/islet/ui/views/setup_mode.h"

#include "chrome/browser/islet/text.h"
#include "chrome/browser/ui/views/extensions/extensions_toolbar_desktop.h"
#include "chrome/browser/ui/views/location_bar/location_bar_view.h"
#include "chrome/browser/ui/views/omnibox/omnibox_view_views.h"
#include "chrome/browser/ui/views/toolbar/home_button.h"
#include "chrome/browser/ui/views/toolbar/toolbar_view.h"
#include "ui/views/accessibility/view_accessibility.h"

namespace islet {

SetupMode::SetupMode(ToolbarView& toolbar,
                     views::View& environment,
                     views::View& settings,
                     views::View& menu)
    : toolbar_(toolbar),
      environment_(environment),
      settings_(settings),
      menu_(menu) {
  observation_.Observe(&State::Get());
  Apply();
}

SetupMode::~SetupMode() = default;

void SetupMode::OnIsletChanged(const Snapshot& before) {
  const Config& config = State::Get().config();
  if (before.config.setup_done != config.setup_done ||
      before.config.chinese != config.chinese) {
    Apply();
  }
}

void SetupMode::Apply() {
  const bool done = State::Get().config().setup_done;
  environment_->SetVisible(done);
  settings_->SetVisible(done);
  settings_->GetViewAccessibility().SetName(Text(u"设置", u"Settings"));
  settings_->SetTooltipText(Text(u"设置 (⌘,)", u"Settings (⌘,)"));
  menu_->SetVisible(done);
  toolbar_->home_button()->SetEnabled(done);
  if (auto* const extensions = toolbar_->extensions_container_for_testing()) {
    extensions->UpdateContainerVisibility();
  }
  if (auto* const location = toolbar_->location_bar_view()) {
    location->omnibox_view()->SetReadOnly(!done);
  }
}

}  // namespace islet
