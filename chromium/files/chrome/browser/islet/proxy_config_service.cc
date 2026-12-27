#include "chrome/browser/islet/proxy_config_service.h"

#include <netinet/in.h>
#include <sys/socket.h>

#include <utility>

#include "base/check_op.h"
#include "base/files/file_util.h"
#include "base/files/scoped_file.h"
#include "base/no_destructor.h"
#include "net/base/proxy_server.h"
#include "net/proxy_resolution/proxy_config.h"
#include "net/proxy_resolution/proxy_config_with_annotation.h"
#include "net/traffic_annotation/network_traffic_annotation.h"

namespace islet {
namespace {

constexpr net::NetworkTrafficAnnotationTag kTraffic =
    net::DefineNetworkTrafficAnnotation("islet_port", R"(
      semantics {
        sender: "Islet"
        description: "All traffic goes through the local port the user chose."
        trigger: "Any network request."
        data: "Whatever the request carries."
        destination: LOCAL
      }
      policy {
        cookies_allowed: NO
        setting: "islet://settings/network"
        policy_exception_justification: "Required by design."
      })");

// 在浏览器进程内保留一个从不监听的临时回环端口。未收到有效设置时，
// 外部请求只能得到连接失败，本机服务和内部修复页仍可使用。绝不猜测端口。
struct ClosedPort {
  ClosedPort() {
    base::ScopedFD socket_fd(socket(AF_INET, SOCK_STREAM, 0));
    sockaddr_in addr = {};
    addr.sin_len = sizeof(addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    socklen_t size = sizeof(addr);
    if (socket_fd.is_valid() && base::SetCloseOnExec(socket_fd.get()) &&
        bind(socket_fd.get(), reinterpret_cast<const sockaddr*>(&addr), size) == 0 &&
        getsockname(socket_fd.get(), reinterpret_cast<sockaddr*>(&addr), &size) == 0) {
      port = ntohs(addr.sin_port);
      reserved = std::move(socket_fd);
    }
  }
  uint16_t port = 0;
  base::ScopedFD reserved;
};

// 规则中不允许存在备用项、默认代理或直连。仅使用已确认的非零端口。
uint16_t Route(const Config& config) {
  if (config.port) {
    return config.port;
  }
  static base::NoDestructor<ClosedPort> closed;
  return closed->port;
}

net::ProxyConfigWithAnnotation Current(uint16_t port) {
  CHECK_NE(port, 0);
  const Config& config = State::Get().config();
  net::ProxyConfig proxy;
  auto& rules = proxy.proxy_rules();
  rules.type = net::ProxyConfig::ProxyRules::Type::PROXY_LIST;
  const auto server = net::ProxyServer::FromSchemeHostAndPort(
      config.socks ? net::ProxyServer::SCHEME_SOCKS5
                   : net::ProxyServer::SCHEME_HTTP,
      "127.0.0.1", port);
  CHECK(server.is_valid());
  CHECK_EQ(server.GetPort(), port);
  rules.single_proxies.SetSingleProxyServer(server);
  return net::ProxyConfigWithAnnotation(proxy, kTraffic);
}

}  // namespace

ProxyConfigService::ProxyConfigService() {
  observation_.Observe(&State::Get());
}

ProxyConfigService::~ProxyConfigService() = default;

void ProxyConfigService::AddObserver(
    net::ProxyConfigService::Observer* observer) {
  observers_.AddObserver(observer);
}

void ProxyConfigService::RemoveObserver(
    net::ProxyConfigService::Observer* observer) {
  observers_.RemoveObserver(observer);
}

net::ProxyConfigService::ConfigAvailability
ProxyConfigService::GetLatestProxyConfig(
    net::ProxyConfigWithAnnotation* config) {
  const uint16_t port = Route(State::Get().config());
  if (!port) {
    // 无法保留拒绝端口时挂起，CONFIG_UNSET 会被当作直连。
    return CONFIG_PENDING;
  }
  *config = Current(port);
  return CONFIG_VALID;
}

void ProxyConfigService::OnIsletChanged(const Snapshot& before) {
  const Config& config = State::Get().config();
  if (config.port == before.config.port && config.socks == before.config.socks) {
    return;
  }
  const uint16_t port = Route(config);
  if (!port) {
    return;
  }
  for (auto& observer : observers_) {
    observer.OnProxyConfigChanged(Current(port), CONFIG_VALID);
  }
}

}  // namespace islet
