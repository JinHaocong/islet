#include "chrome/browser/islet/state.h"

#include <errno.h>
#include <sys/stat.h>

#include <algorithm>
#include <optional>
#include <utility>

#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/islet/backend.h"
#include "chrome/browser/islet/connection.h"
#include "third_party/icu/source/i18n/unicode/timezone.h"

namespace islet {
namespace {

std::string Text(const base::DictValue& dict,
                 std::string_view key,
                 std::string_view fallback = "") {
  const std::string* text = dict.FindString(key);
  return text ? *text : std::string(fallback);
}

// 缺少的字段沿用默认值，与后台的读法一致。
Config ReadConfig(const base::DictValue& dict) {
  Config config;
  if (const base::DictValue* proxy = dict.FindDict("proxy")) {
    const std::string kind = Text(*proxy, "kind");
    config.socks = kind == "socks5";
    const int port = proxy->FindInt("port").value_or(0);
    if ((kind == "http" || config.socks) && port > 0 && port <= 65535) {
      config.port = static_cast<uint16_t>(port);
    }
  }
  config.timezone = Text(dict, "timezone", config.timezone);
  config.language = Text(dict, "language", config.language);
  config.chinese = Text(dict, "uiLanguage", "zh") != "en";
  const std::string theme = Text(dict, "theme", "system");
  config.theme = theme == "light"  ? Theme::kLight
                 : theme == "dark" ? Theme::kDark
                                   : Theme::kSystem;
  if (const base::DictValue* hide = dict.FindDict("hide")) {
    config.hide_gpu = hide->FindBool("gpu").value_or(true);
    config.hide_os_version = hide->FindBool("osVersion").value_or(true);
  }
  config.setup_done = dict.FindBool("setupDone").value_or(false);
  return config;
}

Session ReadSession(const base::DictValue& dict) {
  Session session;
  session.id = Text(dict, "session");
  session.chat = Text(dict, "chat");
  session.folder = Text(dict, "cwd");
  if (const base::DictValue* place = dict.FindDict("place")) {
    session.in_islet = Text(*place, "kind") == "islet";
  }
  const std::string activity = Text(dict, "activity");
  session.running = activity == "running";
  session.waiting = activity == "waiting";
  session.declined = activity == "declined";
  session.done = activity == "done";
  return session;
}

Snapshot ReadSnapshot(const base::DictValue& dict) {
  Snapshot snapshot;
  if (const base::DictValue* config = dict.FindDict("config")) {
    snapshot.config = ReadConfig(*config);
  }
  snapshot.sync = Sync::kReady;
  snapshot.online = dict.FindBool("online").value_or(false);
  if (const double at = dict.FindDouble("proxyTestedAt").value_or(0); at > 0) {
    snapshot.proxy_usable = dict.FindBool("proxyUsable");
    snapshot.proxy_tested_at = base::Time::FromMillisecondsSinceUnixEpoch(at);
  }
  snapshot.signed_in = dict.FindBool("signedIn").value_or(false);
  if (const base::ListValue* checked = dict.FindList("checked")) {
    snapshot.check_failed = std::ranges::any_of(*checked, [](const auto& item) {
      return item.is_dict() && Text(item.GetDict(), "outcome") == "fail";
    });
  }
  if (const double at = dict.FindDouble("checkedAt").value_or(0); at > 0) {
    snapshot.checked_at = base::Time::FromMillisecondsSinceUnixEpoch(at);
  }
  if (const base::ListValue* sessions = dict.FindList("sessions")) {
    for (const base::Value& item : *sessions) {
      if (item.is_dict()) {
        snapshot.sessions.push_back(ReadSession(item.GetDict()));
      }
    }
  }
  if (const base::ListValue* failures = dict.FindList("recentFailures")) {
    for (const base::Value& item : *failures) {
      if (item.is_dict()) {
        snapshot.failures.push_back(
            {Text(item.GetDict(), "chat"), Text(item.GetDict(), "id")});
      }
    }
  }
  if (const base::ListValue* chats = dict.FindList("chats")) {
    for (const base::Value& item : *chats) {
      if (item.is_dict()) {
        snapshot.chats.push_back(
            {Text(item.GetDict(), "chat"), Text(item.GetDict(), "cwd")});
      }
    }
  }
  snapshot.mac_timezone = Text(dict, "macTimezone");
  return snapshot;
}

// 后台没有启动时读不到 Mac 的时区，用系统的答案代替。
std::string DetectTimezone() {
  std::unique_ptr<icu::TimeZone> zone(icu::TimeZone::detectHostTimeZone());
  icu::UnicodeString id;
  std::string name;
  zone->getID(id).toUTF8String(name);
  return name;
}

base::TimeDelta RetryDelay(int failures) {
  return base::Milliseconds(std::min(2000, 100 << std::min(failures, 5)));
}

}  // namespace

// static
State& State::Get() {
  static base::NoDestructor<State> state;
  return *state;
}

State::State() = default;
State::~State() = default;

void State::Load() {
  // 只预读显示偏好。缺少配置由后台按首次使用处理，无法读取或解析时不推测网络出口。
  Snapshot next;
  const auto path = HomeDirectory().Append("config.json");
  std::string text;
  struct stat info = {};
  if (lstat(path.value().c_str(), &info) == 0 || errno != ENOENT) {
    next.sync = Sync::kInvalid;
    if (S_ISREG(info.st_mode) && base::ReadFileToString(path, &text)) {
      if (auto dict = base::JSONReader::ReadDict(text, base::JSON_PARSE_RFC)) {
        next.config = ReadConfig(*dict);
        if (!dict->contains("proxy") || next.config.port) {
          next.sync = Sync::kPending;
        }
        // 即使磁盘里的端口合法，也只允许使用 isletd 通过整份配置校验后发布的端口。
        next.config.port = 0;
      }
    }
  }
  next.mac_timezone = DetectTimezone();
  now_ = std::move(next);
}

void State::Watch() {
  StartBackend(base::BindOnce(&State::Connect, weak_factory_.GetWeakPtr()));
}

void State::Connect() {
  ++generation_;
  watching_ = std::make_unique<Request>(
      base::DictValue().Set("op", "watch"),
      base::BindRepeating(&State::OnReply, weak_factory_.GetWeakPtr()),
      base::BindOnce(&State::OnClosed, weak_factory_.GetWeakPtr()));
}

void State::OnReply(base::DictValue reply) {
  const base::DictValue* state = reply.FindDict("state");
  Snapshot next;
  if (state && Text(reply, "type") == "state") {
    next = ReadSnapshot(*state);
  }
  if (!next.config.port || !state || !state->FindBool("online").has_value()) {
    next = now_;
    next.sync = Sync::kInvalid;
    next.config.port = 0;
    next.proxy_usable.reset();
    next.proxy_tested_at = base::Time();
    next.online = false;
  } else {
    failures_ = 0;
  }
  Set(std::move(next));
}

// 后台崩溃后由系统重新启动，这里只要重连。连续几次都不行时，自己再启动一次。
void State::OnClosed() {
  watching_.reset();
  // 失联与代理端口断开是两件事，保留最后一次已校验的出口，撤下可用状态。
  if (now_.sync != Sync::kInvalid && now_.sync != Sync::kDisconnected) {
    Snapshot next = now_;
    next.sync = Sync::kDisconnected;
    Set(std::move(next));
  }
  ++failures_;
  const auto next = failures_ % 8 == 0 ? &State::Watch : &State::Connect;
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, base::BindOnce(next, weak_factory_.GetWeakPtr()),
      RetryDelay(failures_));
}

void State::Set(Snapshot next) {
  next.generation = generation_;
  if (next.mac_timezone.empty()) {
    next.mac_timezone = now_.mac_timezone;
  }
  if (next == now_) {
    return;
  }
  const Snapshot before = std::exchange(now_, std::move(next));
  observers_.Notify(&Observer::OnIsletChanged, before);
}

std::string State::timezone() const {
  return config().timezone == "system" ? now_.mac_timezone : config().timezone;
}

int State::active_sessions() const {
  return std::ranges::count_if(now_.sessions, [](const Session& session) {
    return session.in_islet && (session.running || session.waiting);
  });
}

std::string State::project_of(std::string_view chat) const {
  const auto find = [chat](const auto& items) -> std::string {
    const auto found = std::ranges::find(
        items, chat, [](const auto& item) -> std::string_view { return item.chat; });
    return found == items.end()
               ? std::string()
               : base::FilePath(found->folder).BaseName().value();
  };
  const std::string running = find(now_.sessions);
  return running.empty() ? find(now_.chats) : running;
}

}  // namespace islet
