// 会话提醒由应用统一处理，与标签页的生命周期无关。
#ifndef CHROME_BROWSER_ISLET_UI_REMINDERS_H_
#define CHROME_BROWSER_ISLET_UI_REMINDERS_H_

#include <string>

#include "chrome/browser/islet/page.mojom.h"

namespace islet {

struct Snapshot;

void LoadReminders();
void UpdateReminders(const Snapshot& before, const Snapshot& now);
void StopReminders();

mojom::Reminder ReminderFor(const std::string& chat);
void SaveReminder(const std::string& chat,
                  mojom::Reminder mode,
                  mojom::PageHandler::SetReminderCallback callback);
void CheckTestReminder(bool click,
                       mojom::PageHandler::TestReminderCallback callback);

}  // namespace islet
#endif  // CHROME_BROWSER_ISLET_UI_REMINDERS_H_
