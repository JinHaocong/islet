// 浏览器里的当前环境：设置、端口是否能用、正在进行的会话。

#ifndef CHROME_BROWSER_ISLET_STATE_H_
#define CHROME_BROWSER_ISLET_STATE_H_

#include <stdint.h>

#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/time/time.h"
#include "base/values.h"

namespace islet {

class Request;

enum class Theme { kLight, kDark, kSystem };
enum class Sync { kPending, kReady, kDisconnected, kInvalid };

// `config.json` 里浏览器用得到的部分。
struct Config {
  bool socks = false;
  // 零表示还没有经后台校验的代理，不能回退到默认端口或直接联网。
  uint16_t port = 0;
  // `system` 表示跟随 Mac。
  std::string timezone = "America/Los_Angeles";
  std::string language = "en-US";
  bool chinese = true;
  Theme theme = Theme::kSystem;
  bool hide_gpu = true;
  bool hide_os_version = true;
  bool setup_done = false;

  bool operator==(const Config&) const = default;
};

struct Session {
  std::string id;
  std::string chat;
  std::string folder;
  // 在 Islet 里打开的才会受浏览器影响，Orca 和终端里的不会。
  bool in_islet = false;
  bool running = false;
  bool waiting = false;
  bool declined = false;
  bool done = false;

  bool operator==(const Session&) const = default;
};

struct Chat {
  std::string chat;
  std::string folder;

  bool operator==(const Chat&) const = default;
};

struct ChatFailure {
  std::string chat;
  std::string id;

  bool operator==(const ChatFailure&) const = default;
};

struct Snapshot {
  // 新连接的第一帧只同步现状，不重放历史提醒。
  uint64_t generation = 0;
  std::vector<ChatFailure> failures;
  Config config;
  Sync sync = Sync::kPending;
  bool online = false;
  std::optional<bool> proxy_usable;
  base::Time proxy_tested_at;
  bool signed_in = false;
  bool check_failed = false;
  // 从来没有检查过时为空。
  base::Time checked_at;
  std::vector<Session> sessions;
  std::vector<Chat> chats;
  std::string mac_timezone;

  bool operator==(const Snapshot&) const = default;
};

// 只在界面线程使用。
class State {
 public:
  class Observer : public base::CheckedObserver {
   public:
    virtual void OnIsletChanged(const Snapshot& before) = 0;
  };

  static State& Get();

  State(const State&) = delete;
  State& operator=(const State&) = delete;

  // 启动时读取显示偏好。网络出口要等后台校验通过。
  void Load();
  // 启动后台服务并持续接收变化。
  void Watch();

  const Snapshot& now() const { return now_; }
  const Config& config() const { return now_.config; }
  // 设置里的时区，跟随 Mac 时换成实际的名称。
  std::string timezone() const;
  // 正在 Islet 里运行或等待确认的会话数。
  int active_sessions() const;
  // 聊天所在的项目名，找不到时为空。
  std::string project_of(std::string_view chat) const;

  void AddObserver(Observer* observer) { observers_.AddObserver(observer); }
  void RemoveObserver(Observer* observer) { observers_.RemoveObserver(observer); }

 private:
  friend class base::NoDestructor<State>;
  State();
  ~State();

  void Connect();
  void OnReply(base::DictValue reply);
  void OnClosed();
  void Set(Snapshot next);

  Snapshot now_;
  std::unique_ptr<Request> watching_;
  int failures_ = 0;
  uint64_t generation_ = 0;
  base::ObserverList<Observer> observers_;
  base::WeakPtrFactory<State> weak_factory_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_STATE_H_
