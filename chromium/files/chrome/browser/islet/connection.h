// 到后台服务 isletd 的一条连接。

#ifndef CHROME_BROWSER_ISLET_CONNECTION_H_
#define CHROME_BROWSER_ISLET_CONNECTION_H_

#include <stdint.h>

#include <memory>
#include <vector>

#include "base/containers/span.h"
#include "base/files/file_descriptor_watcher_posix.h"
#include "base/files/file_path.h"
#include "base/files/scoped_file.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/sequence_checker.h"

namespace islet {

// Islet 自己的目录，默认 `~/.islet`。测试时用环境变量 `ISLET_HOME` 换成别处。
base::FilePath HomeDirectory();

// 仅限显式指定临时用户目录和模拟钥匙串的独立原生测试。
bool IsIsolatedTestProfile();

// 只负责收发字节。要在线程池的序列上使用，不能用在界面线程。
class Connection {
 public:
  using DataCallback = base::RepeatingCallback<void(std::vector<uint8_t>)>;

  Connection(DataCallback on_data, base::OnceClosure on_closed);
  Connection(const Connection&) = delete;
  Connection& operator=(const Connection&) = delete;
  ~Connection();

  // 连不上时返回 false，不调用 `on_closed`。
  bool Open();
  // 一次只保留一个尚未写完的分片。成功答复后才可继续发送。
  void Write(base::span<const uint8_t> bytes,
             base::OnceCallback<void(bool)> drained = {});
  // 对方处理不过来时先停止读取，由系统的缓冲让后台慢下来。
  void SetReading(bool reading);

 private:
  void OnReadable();
  void Flush();
  void Close();

  const DataCallback on_data_;
  base::OnceClosure on_closed_;
  base::ScopedFD socket_;
  std::vector<uint8_t> unsent_;
  size_t offset_ = 0;
  base::OnceCallback<void(bool)> drained_;
  std::unique_ptr<base::FileDescriptorWatcher::Controller> readable_;
  std::unique_ptr<base::FileDescriptorWatcher::Controller> writable_;
  SEQUENCE_CHECKER(sequence_checker_);
  base::WeakPtrFactory<Connection> weak_factory_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_CONNECTION_H_
