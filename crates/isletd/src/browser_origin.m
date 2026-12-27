#import <AppKit/NSRunningApplication.h>
#import <Foundation/NSURL.h>
#include <stdbool.h>
#include <string.h>

// 仅查询连接对端的启动位置，不读取进程参数或环境。
bool islet_browser_launched_from(pid_t pid, const char *expected) {
    @autoreleasepool {
        NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        const char *path = app.executableURL.fileSystemRepresentation;
        return path && strcmp(path, expected) == 0;
    }
}
