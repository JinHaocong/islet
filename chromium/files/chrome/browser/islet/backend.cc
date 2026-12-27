#include "chrome/browser/islet/backend.h"

#include <memory>
#include <optional>
#include <utility>

#include "base/apple/bundle_locations.h"
#include "base/containers/extend.h"
#include "base/containers/span.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/weak_ptr.h"
#include "base/numerics/byte_conversions.h"
#include "base/process/launch.h"
#include "base/strings/string_view_util.h"
#include "base/task/bind_post_task.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/islet/connection.h"

namespace islet {
namespace {

scoped_refptr<base::SequencedTaskRunner> NewSequence() {
  return base::ThreadPool::CreateSequencedTaskRunner(
      {base::MayBlock(), base::TaskPriority::USER_VISIBLE,
       base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN});
}

}  // namespace

class Request::Worker {
 public:
  Worker(base::DictValue message,
         ReplyCallback on_reply,
         base::OnceClosure on_closed)
      : on_reply_(std::move(on_reply)),
        connection_(base::BindRepeating(&Worker::OnData,
                                        base::Unretained(this)),
                    std::move(on_closed)) {
    const std::string body = base::WriteJson(message).value_or("{}");
    std::vector<uint8_t> frame;
    base::Extend(frame,
                 base::U32ToBigEndian(static_cast<uint32_t>(body.size())));
    base::Extend(frame, base::as_byte_span(body));
    opened_ = connection_.Open();
    connection_.Write(frame);
  }

  bool opened() const { return opened_; }

 private:
  // 收到的内容可能在任意位置断开，凑齐一条再处理。
  void OnData(std::vector<uint8_t> bytes) {
    base::Extend(pending_, bytes);
    base::span<const uint8_t> rest(pending_);
    while (rest.size() >= 4) {
      const size_t length = base::U32FromBigEndian(rest.first<4>());
      if (rest.size() - 4 < length) {
        break;
      }
      const auto body = rest.subspan(4u, length);
      rest = rest.subspan(4 + length);
      auto reply =
          base::JSONReader::ReadDict(base::as_string_view(body), base::JSON_PARSE_RFC);
      if (reply) {
        on_reply_.Run(*std::move(reply));
      }
    }
    pending_ = std::vector<uint8_t>(rest.begin(), rest.end());
  }

  const ReplyCallback on_reply_;
  std::vector<uint8_t> pending_;
  bool opened_ = false;
  Connection connection_;
};

Request::Request(base::DictValue message,
                 ReplyCallback on_reply,
                 base::OnceClosure on_closed) {
  auto [closed, not_opened] = base::SplitOnceCallback(std::move(on_closed));
  worker_ = base::SequenceBound<Worker>(
      NewSequence(), std::move(message),
      base::BindPostTaskToCurrentDefault(std::move(on_reply)),
      base::BindPostTaskToCurrentDefault(std::move(closed)));
  worker_.AsyncCall(&Worker::opened)
      .Then(base::BindOnce(
          [](base::OnceClosure not_opened, bool opened) {
            if (!opened) {
              std::move(not_opened).Run();
            }
          },
          std::move(not_opened)));
}

Request::~Request() = default;

void Ask(base::DictValue message,
         base::OnceCallback<void(base::DictValue)> on_reply) {
  // 请求保存在自己的回调里，答复或断开后一起释放。
  struct Pending {
    std::unique_ptr<Request> request;
    base::OnceCallback<void(base::DictValue)> on_reply;
  };
  auto pending = std::make_unique<Pending>();
  Pending* const raw = pending.get();
  raw->on_reply = std::move(on_reply);
  auto finish = base::BindRepeating(
      [](std::unique_ptr<Pending>& pending, base::DictValue reply) {
        if (auto done = std::move(pending)) {
          std::move(done->on_reply).Run(std::move(reply));
        }
      },
      base::OwnedRef(std::move(pending)));
  raw->request = std::make_unique<Request>(
      std::move(message), finish,
      base::BindOnce(finish, base::DictValue()));
}

void StartBackend(base::OnceClosure on_done) {
  NewSequence()->PostTaskAndReply(
      FROM_HERE, base::BindOnce([] {
        // 原生测试由驱动管理临时后台，不能意外注册或唤醒用户的 launchd 服务。
        if (IsIsolatedTestProfile()) {
          return;
        }
        const base::FilePath program = base::apple::OuterBundlePath()
                                           .Append("Contents")
                                           .Append("Helpers")
                                           .Append("isletd");
        // 这个程序自己最多等 5 秒，所以可以一直等到它退出。
        base::LaunchOptions options;
        options.wait = true;
        base::LaunchProcess({program.value(), "start"}, options);
      }),
      std::move(on_done));
}

}  // namespace islet
