#include "chrome/browser/islet/connection.h"

#include <errno.h>
#include <fcntl.h>
#include <libproc.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#include <algorithm>
#include <array>
#include <string>
#include <utility>

#include "base/apple/bundle_locations.h"
#include "base/command_line.h"
#include "base/environment.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/posix/eintr_wrapper.h"
#include "base/strings/string_view_util.h"

namespace islet {
namespace {
constexpr size_t kReadSize = 64 * 1024;
constexpr size_t kWriteSize = 128 * 1024;

// 所有通道先检查内核提供的同用户进程身份。不能仅凭套接字位置决定是否发送正文。
bool TrustedService(int socket) {
  uid_t uid = 0;
  gid_t gid = 0;
  pid_t pid = 0;
  socklen_t length = sizeof(pid);
  if (getpeereid(socket, &uid, &gid) != 0 || uid != geteuid() ||
      getsockopt(socket, SOL_LOCAL, LOCAL_PEERPID, &pid, &length) != 0 ||
      length != sizeof(pid) || pid <= 1) {
    return false;
  }
  std::array<char, PROC_PIDPATHINFO_MAXSIZE> path = {};
  const int size = proc_pidpath(pid, path.data(), path.size());
  if (size <= 0 || static_cast<size_t>(size) >= path.size()) {
    return false;
  }
  const base::FilePath actual(base::as_string_view(
      base::span(path).first(static_cast<size_t>(size))));
  const auto expected = base::apple::OuterBundlePath()
                            .Append("Contents")
                            .Append("Helpers")
                            .Append("isletd");
  if (actual == expected) {
    return true;
  }
  if (!IsIsolatedTestProfile() ||
      !actual.value().ends_with("/target/debug/isletd")) {
    return false;
  }
  const auto test = base::Environment::Create()->GetVar("ISLET_TEST_DAEMON");
  return test && actual.value() == *test;
}
}  // namespace

base::FilePath HomeDirectory() {
  auto custom = base::Environment::Create()->GetVar("ISLET_HOME");
  return custom ? base::FilePath(*custom)
                : base::GetHomeDir().Append(".islet");
}

bool IsIsolatedTestProfile() {
  if (!base::CommandLine::ForCurrentProcess()->HasSwitch("use-mock-keychain")) {
    return false;
  }
  auto custom = base::Environment::Create()->GetVar("ISLET_HOME");
  if (!custom) {
    return false;
  }
  const base::FilePath root(*custom);
  const auto home = root.DirName();
  return root.BaseName().value() == ".islet" &&
         home.DirName().value() == "/private/tmp" &&
         home.BaseName().value().starts_with("islet-e2e.") &&
         base::MakeAbsoluteFilePath(root) == root;
}

Connection::Connection(DataCallback on_data, base::OnceClosure on_closed)
    : on_data_(std::move(on_data)), on_closed_(std::move(on_closed)) {}

Connection::~Connection() = default;

bool Connection::Open() {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  const std::string path =
      HomeDirectory().Append("run").Append("isletd.sock").value();
  sockaddr_un address = {};
  address.sun_family = AF_UNIX;
  base::span<char> target(address.sun_path);
  // 最后一位留给结尾的 0。
  if (path.size() >= target.size()) {
    return false;
  }
  target.copy_prefix_from(path);

  base::ScopedFD socket(::socket(AF_UNIX, SOCK_STREAM, 0));
  const int no_signal = 1;
  if (!socket.is_valid() || !base::SetCloseOnExec(socket.get()) ||
      setsockopt(socket.get(), SOL_SOCKET, SO_NOSIGPIPE, &no_signal,
                 sizeof(no_signal)) != 0 ||
      HANDLE_EINTR(connect(socket.get(),
                           reinterpret_cast<const sockaddr*>(&address),
                           sizeof(address))) != 0 ||
      !TrustedService(socket.get()) || !base::SetNonBlocking(socket.get())) {
    return false;
  }
  socket_ = std::move(socket);
  SetReading(true);
  return true;
}

void Connection::SetReading(bool reading) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  if (!reading || !socket_.is_valid()) {
    readable_.reset();
  } else if (!readable_) {
    // 停止监听时，回调随之失效，所以可以用裸指针。
    readable_ = base::FileDescriptorWatcher::WatchReadable(
        socket_.get(), base::BindRepeating(&Connection::OnReadable,
                                           base::Unretained(this)));
  }
}

void Connection::OnReadable() {
  std::vector<uint8_t> bytes(kReadSize);
  const ssize_t count =
      HANDLE_EINTR(read(socket_.get(), bytes.data(), bytes.size()));
  if (count > 0) {
    bytes.resize(static_cast<size_t>(count));
    on_data_.Run(std::move(bytes));
  } else if (count == 0 || (errno != EAGAIN && errno != EWOULDBLOCK)) {
    Close();
  }
}

void Connection::Write(base::span<const uint8_t> bytes,
                       base::OnceCallback<void(bool)> drained) {
  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
  if (!socket_.is_valid() || !unsent_.empty() || bytes.size() > kWriteSize) {
    if (drained) {
      std::move(drained).Run(false);
    }
    return;
  }
  drained_ = std::move(drained);
  unsent_.assign(bytes.begin(), bytes.end());
  Flush();
}

void Connection::Flush() {
  while (offset_ < unsent_.size()) {
    auto rest = base::span(unsent_).subspan(offset_);
    const ssize_t count = HANDLE_EINTR(write(socket_.get(), rest.data(), rest.size()));
    if (count <= 0) {
      if (count == 0 || (errno != EAGAIN && errno != EWOULDBLOCK)) {
        return Close();
      }
      if (!writable_) {
        writable_ = base::FileDescriptorWatcher::WatchWritable(
            socket_.get(),
            base::BindRepeating(&Connection::Flush, base::Unretained(this)));
      }
      return;
    }
    offset_ += static_cast<size_t>(count);
  }
  writable_.reset();
  offset_ = 0;
  unsent_.clear();
  if (drained_) {
    std::move(drained_).Run(true);
  }
}

void Connection::Close() {
  readable_.reset();
  writable_.reset();
  socket_.reset();
  if (drained_) {
    std::move(drained_).Run(false);
  }
  if (on_closed_) {
    std::move(on_closed_).Run();
  }
}

}  // namespace islet
