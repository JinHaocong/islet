// 向后台服务发请求。消息格式与 `crates/islet-core/src/wire.rs` 相同。

#ifndef CHROME_BROWSER_ISLET_BACKEND_H_
#define CHROME_BROWSER_ISLET_BACKEND_H_

#include <stdint.h>

#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/threading/sequence_bound.h"
#include "base/values.h"

namespace islet {

// 一条连接上可以收到多条回复。销毁后不再有回调。
class Request {
 public:
  using ReplyCallback = base::RepeatingCallback<void(base::DictValue)>;

  // `on_closed` 在连不上或连接断开时调用一次。两个回调都在当前序列上运行。
  Request(base::DictValue message,
          ReplyCallback on_reply,
          base::OnceClosure on_closed);
  Request(const Request&) = delete;
  Request& operator=(const Request&) = delete;
  ~Request();

 private:
  class Worker;
  base::SequenceBound<Worker> worker_;
};

// 只等一次答复。连不上时答复为空。
void Ask(base::DictValue message,
         base::OnceCallback<void(base::DictValue)> on_reply);

// 确认后台已经运行，没有运行时启动它。完成后在当前序列上调用 `on_done`。
void StartBackend(base::OnceClosure on_done);

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_BACKEND_H_
