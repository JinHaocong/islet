// 上网端口。只看 Islet 的设置，不看系统代理、扩展程序和命令行。

#ifndef CHROME_BROWSER_ISLET_PROXY_CONFIG_SERVICE_H_
#define CHROME_BROWSER_ISLET_PROXY_CONFIG_SERVICE_H_

#include "base/observer_list.h"
#include "base/scoped_observation.h"
#include "chrome/browser/islet/state.h"
#include "net/proxy_resolution/proxy_config_service.h"

namespace islet {

class ProxyConfigService : public net::ProxyConfigService,
                           public State::Observer {
 public:
  ProxyConfigService();
  ~ProxyConfigService() override;

  // net::ProxyConfigService:
  void AddObserver(net::ProxyConfigService::Observer* observer) override;
  void RemoveObserver(net::ProxyConfigService::Observer* observer) override;
  ConfigAvailability GetLatestProxyConfig(
      net::ProxyConfigWithAnnotation* config) override;

  // State::Observer:
  void OnIsletChanged(const Snapshot& before) override;

 private:
  base::ObserverList<net::ProxyConfigService::Observer>::Unchecked observers_;
  base::ScopedObservation<State, State::Observer> observation_{this};
};

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_PROXY_CONFIG_SERVICE_H_
