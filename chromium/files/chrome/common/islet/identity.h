// 网页看到的时区、语言和显卡。浏览器进程把它们写进网页进程的启动参数，
// 这样第一段脚本运行之前就已经生效；之后有变化再通过 RendererConfiguration 通知。

#ifndef CHROME_COMMON_ISLET_IDENTITY_H_
#define CHROME_COMMON_ISLET_IDENTITY_H_

#include <string>

namespace base {
class CommandLine;
}

namespace islet {

struct Identity {
  std::string timezone;
  std::string language;
  bool hide_gpu = true;
};

// 浏览器进程启动网页进程时调用。
void AddIdentity(const Identity& identity, base::CommandLine& command_line);

// 网页进程启动时调用，要在创建脚本环境之前。语言由 ChromeMainDelegate 设置。
void ApplyTimezone(const base::CommandLine& command_line);

}  // namespace islet

#endif  // CHROME_COMMON_ISLET_IDENTITY_H_
