#include "chrome/browser/islet/ui/main_parts.h"

#include <string>

#include "base/command_line.h"
#include "base/functional/callback_helpers.h"
#include "base/strings/strcat.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/islet/ui/reminders.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/themes/theme_service.h"
#include "chrome/browser/themes/theme_service_factory.h"
#include "chrome/common/chrome_switches.h"
#include "chrome/common/pref_names.h"
#include "components/language/core/browser/pref_names.h"
#include "components/prefs/pref_service.h"
#include "components/signin/public/base/signin_pref_names.h"
#include "components/sync/base/command_line_switches.h"
#include "content/public/browser/service_worker_context.h"
#include "content/public/browser/storage_partition.h"
#include "third_party/blink/public/common/peerconnection/webrtc_ip_handling_policy.h"

namespace islet {
namespace {

// 与 Chrome 一样，带上不分地区的语言，例如 `en-US,en`。
std::string AcceptLanguages(const std::string& language) {
  const std::string base = language.substr(0, language.find('-'));
  return base == language ? language : base::StrCat({language, ",", base});
}

void Apply(Profile& profile) {
  const Config& config = State::Get().config();
  PrefService& prefs = *profile.GetPrefs();
  const std::string languages = AcceptLanguages(config.language);
  prefs.SetString(language::prefs::kSelectedLanguages, languages);
  prefs.SetString(language::prefs::kAcceptLanguages, languages);

  using Scheme = ThemeService::BrowserColorScheme;
  const Scheme scheme = config.theme == Theme::kLight  ? Scheme::kLight
                        : config.theme == Theme::kDark ? Scheme::kDark
                                                       : Scheme::kSystem;
  ThemeService* const theme = ThemeServiceFactory::GetForProfile(&profile);
  if (theme && theme->GetBrowserColorScheme() != scheme) {
    theme->SetBrowserColorScheme(scheme);
  }
}

}  // namespace

void PrepareBrowser() {
  State::Get().Load();
  LoadReminders();
  base::CommandLine& command_line = *base::CommandLine::ForCurrentProcess();
  command_line.AppendSwitch(syncer::kDisableSync);
  command_line.AppendSwitch(switches::kNoFirstRun);
  command_line.AppendSwitch(switches::kNoDefaultBrowserCheck);
}

MainParts::MainParts() = default;
MainParts::~MainParts() = default;

void MainParts::PostProfileInit(Profile* profile, bool is_initial_profile) {
  PrefService& prefs = *profile->GetPrefs();
  // 网页里仍可以登录谷歌，只是浏览器自己不登录、不同步。
  prefs.SetBoolean(prefs::kSigninAllowed, false);
  prefs.SetBoolean(prefs::kSigninAllowedOnNextStartup, false);
  // 局域网 IP 不提供给网页。直连已被系统限制拦下，这里让它不再尝试。
  prefs.SetString(prefs::kWebRTCIPHandlingPolicy,
                  blink::kWebRTCIPHandlingDisableNonProxiedUdp);
  Apply(*profile);
}

void MainParts::PreMainMessageLoopRun() {
  observation_.Observe(&State::Get());
  State::Get().Watch();
}

void MainParts::PostMainMessageLoopRun() {
  observation_.Reset();
  StopReminders();
}

void MainParts::OnIsletChanged(const Snapshot& before) {
  UpdateReminders(before, State::Get().now());
  const Config& config = State::Get().config();
  if (config.language == before.config.language &&
      config.theme == before.config.theme) {
    return;
  }
  for (Profile* profile :
       g_browser_process->profile_manager()->GetLoadedProfiles()) {
    Apply(*profile);
    if (config.language == before.config.language) {
      continue;
    }
    // 正在运行的后台脚本会留着旧的语言列表，停掉后网页用到时会重新启动。
    profile->ForEachLoadedStoragePartition(
        [](content::StoragePartition* partition) {
          partition->GetServiceWorkerContext()->StopAllServiceWorkers(
              base::DoNothing());
        });
  }
}

}  // namespace islet
