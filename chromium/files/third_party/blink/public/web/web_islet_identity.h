// 网页看到的时区、语言和显卡。对整个网页进程生效，包括各种后台脚本。

#ifndef THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_ISLET_IDENTITY_H_
#define THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_ISLET_IDENTITY_H_

#include "third_party/blink/public/platform/web_common.h"
#include "third_party/blink/public/platform/web_string.h"

namespace blink {

class BLINK_EXPORT WebIsletIdentity {
 public:
  // 只在主线程调用。内容没有变化时什么也不做。
  static void Change(const WebString& timezone,
                     const WebString& language,
                     bool hide_gpu);
};

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_PUBLIC_WEB_WEB_ISLET_IDENTITY_H_
