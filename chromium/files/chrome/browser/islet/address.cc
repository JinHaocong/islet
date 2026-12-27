#include "chrome/browser/islet/address.h"

#include "base/strings/strcat.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/islet/state.h"

namespace islet {

GURL PageUrl(std::string_view page) {
  return GURL(base::StrCat({"chrome://", kHost, "/", page}));
}

bool IsPage(const GURL& url) {
  return url.SchemeIs("chrome") &&
         (url.host() == kHost || url.host() == kNewTab);
}

std::string_view PageKind(const GURL& url) {
  if (!IsPage(url)) {
    return {};
  }
  const std::string_view path = url.path().substr(1);
  return path.substr(0, path.find('/'));
}

std::u16string DisplayAddress(const GURL& url) {
  const std::string_view kind = PageKind(url);
  if (kind.empty() || kind == kNewTab) {
    return {};
  }
  std::string rest(url.path().substr(1));
  if (kind == "claude") {
    const std::string_view chat = url.path().substr(sizeof("/claude/") - 1);
    rest = base::StrCat({"claude/", State::Get().project_of(chat)});
  }
  return base::UTF8ToUTF16(base::StrCat({"islet://", rest}));
}

}  // namespace islet
