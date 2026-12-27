#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_ISLET_ISLET_IDENTITY_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_ISLET_ISLET_IDENTITY_H_

#include "third_party/blink/renderer/core/core_export.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"

namespace blink {

// 可以在任意线程调用，后台脚本里的画布也用它。
CORE_EXPORT bool IsletHidesGpu();

// 去掉显卡名称里的具体型号，例如 `Apple M4 Pro` 变成 `Apple GPU`。其余部分不变。
CORE_EXPORT String IsletGenericGpu(const String& name);

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_ISLET_ISLET_IDENTITY_H_
