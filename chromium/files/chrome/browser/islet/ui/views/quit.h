// 退出应用前的询问。

#ifndef CHROME_BROWSER_ISLET_UI_VIEWS_QUIT_H_
#define CHROME_BROWSER_ISLET_UI_VIEWS_QUIT_H_

namespace islet {

// 用户要退出时调用。返回真时先不退出，由窗口里的询问决定。
bool AskBeforeQuitting();

// 用户已经选好，不再询问。
void Quit();

}  // namespace islet

#endif  // CHROME_BROWSER_ISLET_UI_VIEWS_QUIT_H_
