#include "chrome/browser/islet/ui/reminders.h"

#include <algorithm>
#include <map>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/files/important_file_writer.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/no_destructor.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/timer/timer.h"
#include "base/uuid.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/islet/connection.h"
#include "chrome/browser/islet/state.h"
#include "chrome/browser/islet/text.h"
#include "chrome/browser/islet/ui/tabs.h"
#include "chrome/browser/notifications/notification_ui_manager.h"
#include "components/os_crypt/common/os_crypt_switches.h"
#include "components/vector_icons/vector_icons.h"
#include "ui/base/models/image_model.h"
#include "ui/message_center/message_center.h"
#include "ui/message_center/public/cpp/notification.h"
#include "ui/message_center/public/cpp/notification_delegate.h"

namespace islet {
namespace {

using Mode = mojom::Reminder;
enum class Event { kWaiting, kReply, kDone, kFailed };

struct Entry {
  Event event;
  base::OneShotTimer timer;
};

// 全部窗口共用一个观察者。同一会话只保留最新的提示。
struct Reminders {
  base::DictValue modes;
  std::map<std::string, Entry> entries;
  bool isolated = false;
  bool testing = false;
  uint32_t count = 0;
  std::string last_id;
};

Reminders& Get() {
  static base::NoDestructor<Reminders> data;
  return *data;
}

base::FilePath File() {
  return HomeDirectory().Append("reminders.json");
}

Mode Preference(const std::string& chat) {
  const auto* value = Get().modes.FindString(chat);
  if (value && *value == "mute") {
    return Mode::kMute;
  }
  return value && *value == "all" ? Mode::kAll : Mode::kAction;
}

std::u16string Title(Event event) {
  switch (event) {
    case Event::kWaiting:
      return Text(u"Claude 正在等你确认", u"Claude needs your approval");
    case Event::kReply:
      return Text(u"Claude 正在等你回复", u"Claude needs your input");
    case Event::kDone:
      return Text(u"Claude 已完成本轮任务", u"Claude finished this turn");
    case Event::kFailed:
      return Text(u"Claude 意外退出", u"Claude quit unexpectedly");
  }
}

std::string Id(const std::string& chat) {
  return "islet-reminder-" + chat;
}

void Dismiss(const std::string& chat) {
  auto& data = Get();
  auto found = data.entries.find(chat);
  if (found == data.entries.end()) {
    return;
  }
  const bool pending = found->second.timer.IsRunning();
  data.entries.erase(found);
  if (pending) {
    return;
  }
  if (auto* manager = g_browser_process->notification_ui_manager()) {
    manager->CancelById(Id(chat), nullptr);
  }
}

void Open(std::string chat) {
  Dismiss(chat);
  ShowChat(chat);
}

bool ShouldShow(const std::string& chat, Event event) {
  const Mode mode = Preference(chat);
  return mode != Mode::kMute && (event != Event::kDone || mode == Mode::kAll) &&
         !ViewingChat(chat);
}

void Display(const std::string& chat, Event event) {
  auto& data = Get();
  if (!ShouldShow(chat, event)) {
    data.entries.erase(chat);
    return;
  }
  // 仅包含通用文案。点击委托在进程内定位标签页，不发送命令或回答审批。
  message_center::Notification notification(
      message_center::NOTIFICATION_TYPE_SIMPLE, Id(chat), Title(event),
      Text(u"点按返回会话", u"Click to return to the chat"),
      ui::ImageModel::FromVectorIcon(vector_icons::kNotificationsIcon,
                                     SkColorSetRGB(0xD3, 0x54, 0x21), 24),
      u"Islet", GURL(),
      message_center::NotifierId(message_center::NotifierType::SYSTEM_COMPONENT,
                                 "islet-reminders"),
      message_center::RichNotificationData(),
      base::MakeRefCounted<message_center::HandleNotificationClickDelegate>(
          base::BindRepeating(&Open, chat)));
  notification.set_silent(true);
  // 直接使用 Chromium 的桌面弹窗，不触发 macOS 的通知权限申请。
  // 隔离测试也经由同一通知中心，低优先级只入队，不弹到用户桌面。
  if (data.testing) {
    notification.set_priority(message_center::LOW_PRIORITY);
  }
  if (auto* manager = g_browser_process->notification_ui_manager()) {
    manager->Add(notification, nullptr);
    if (data.testing) {
      data.last_id = notification.id();
      ++data.count;
    }
  }
}

void Schedule(const std::string& chat, Event event) {
  if ((Get().isolated && !Get().testing) ||
      !base::Uuid::ParseCaseInsensitive(chat).is_valid() ||
      !ShouldShow(chat, event)) {
    return;
  }
  // 终端标题和审批事件可能分两帧到达，避免先报完成再报审批。
  auto& entry = Get().entries[chat];
  entry.event = event;
  entry.timer.Start(FROM_HERE, base::Milliseconds(650),
                    base::BindOnce(&Display, chat, event));
}

}  // namespace

void LoadReminders() {
  auto& data = Get();
  const auto& args = *base::CommandLine::ForCurrentProcess();
  data.isolated = args.HasSwitch(os_crypt::switches::kUseMockKeychain);
  data.testing = data.isolated && args.HasSwitch("islet-test-reminders");
  std::string text;
  if (base::ReadFileToString(File(), &text)) {
    if (auto modes = base::JSONReader::ReadDict(text, base::JSON_PARSE_RFC)) {
      data.modes = std::move(*modes);
    }
  }
}

void StopReminders() {
  Get().entries.clear();
}

void UpdateReminders(const Snapshot& before, const Snapshot& now) {
  auto& entries = Get().entries;
  if (before.generation != now.generation) {
    while (!entries.empty()) {
      Dismiss(std::string(entries.begin()->first));
    }
    return;
  }
  for (const auto& old : before.sessions) {
    const auto found = entries.find(old.chat);
    // 异常退出与会话消失可能先后到达。移除旧进程时要保留对应的退出提醒。
    if (old.in_islet && found != entries.end() &&
        found->second.event != Event::kFailed &&
        std::ranges::find(now.sessions, old) == now.sessions.end()) {
      Dismiss(old.chat);
    }
  }
  for (const auto& session : now.sessions) {
    if (!session.in_islet || session.chat.empty()) {
      continue;
    }
    auto old = std::ranges::find(before.sessions, session.id, &Session::id);
    const bool fresh = old == before.sessions.end() || !old->in_islet ||
                       old->chat != session.chat;
    if (fresh) {
      Dismiss(session.chat);
    }
    if (session.waiting && (fresh || !old->waiting)) {
      Schedule(session.chat, Event::kWaiting);
    } else if (session.declined && (fresh || !old->declined)) {
      Schedule(session.chat, Event::kReply);
    } else if (session.done && !fresh && old->running) {
      Schedule(session.chat, Event::kDone);
    }
  }
  for (const auto& failed : now.failures) {
    if (std::ranges::find(before.failures, failed) == before.failures.end()) {
      Dismiss(failed.chat);
      Schedule(failed.chat, Event::kFailed);
    }
  }
}

mojom::Reminder ReminderFor(const std::string& chat) {
  if (ViewingChat(chat)) {
    Dismiss(chat);
  }
  return Preference(chat);
}

void SaveReminder(const std::string& chat,
                  mojom::Reminder mode,
                  mojom::PageHandler::SetReminderCallback callback) {
  if (!base::Uuid::ParseCaseInsensitive(chat).is_valid()) {
    std::move(callback).Run(false);
    return;
  }
  Dismiss(chat);
  auto& modes = Get().modes;
  if (mode == Mode::kAction) {
    modes.Remove(chat);
  } else {
    modes.Set(chat, mode == Mode::kAll ? "all" : "mute");
  }
  // 只保存非默认选择及聊天编号。共用队列保证快速连选后以最后一次为准。
  static const base::NoDestructor<scoped_refptr<base::SequencedTaskRunner>>
      runner(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskShutdownBehavior::BLOCK_SHUTDOWN}));
  (*runner)->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(
          [](base::DictValue snapshot) {
            const auto json = base::WriteJson(snapshot);
            return json &&
                   base::ImportantFileWriter::WriteFileAtomically(File(), *json);
          },
          modes.Clone()),
      std::move(callback));
}

void CheckTestReminder(bool click,
                       mojom::PageHandler::TestReminderCallback callback) {
  auto& data = Get();
  auto* manager = data.testing ? g_browser_process->notification_ui_manager()
                               : nullptr;
  const auto* last = manager ? manager->FindById(data.last_id, nullptr) : nullptr;
  std::move(callback).Run(data.count,
                          last ? base::UTF16ToUTF8(last->title()) : "",
                          last ? base::UTF16ToUTF8(last->message()) : "");
  if (click && last) {
    message_center::MessageCenter::Get()->ClickOnNotification(
        std::string(last->id()));
  }
}

}  // namespace islet
