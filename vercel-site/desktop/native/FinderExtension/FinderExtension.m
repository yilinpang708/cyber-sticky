#import <Cocoa/Cocoa.h>
#import <FinderSync/FinderSync.h>
#import <pwd.h>
#import <unistd.h>
#import <os/log.h>

@interface CyberStickyFinderExtension : FIFinderSync
@property NSURL *desktop;
@property NSPoint clickPoint;
@end

@implementation CyberStickyFinderExtension
- (instancetype)init {
    self = [super init];
    if (self) {
        struct passwd *user = getpwuid(getuid());
        NSString *home = user ? @(user->pw_dir) : NSHomeDirectory();
        self.desktop = [NSURL fileURLWithPath:[home stringByAppendingPathComponent:@"Desktop"] isDirectory:YES];
        [FIFinderSyncController defaultController].directoryURLs = [NSSet setWithObject:self.desktop];
        os_log(OS_LOG_DEFAULT, "CyberSticky Finder initialized; monitoring %{public}@", self.desktop.path);
        dispatch_async(dispatch_get_main_queue(), ^{
            FIFinderSyncController *controller = [FIFinderSyncController defaultController];
            controller.directoryURLs = [NSSet setWithObject:self.desktop];
            os_log(OS_LOG_DEFAULT, "CyberSticky Finder controller %{public}@ directories %{public}@", controller, controller.directoryURLs);
        });
    }
    return self;
}
- (NSMenu *)menuForMenuKind:(FIMenuKind)kind {
    NSLog(@"CyberSticky Finder menu requested: %lu", (unsigned long)kind);
    if (kind != FIMenuKindContextualMenuForContainer) return nil;
    NSURL *target = [FIFinderSyncController defaultController].targetedURL;
    if (target && ![target.URLByResolvingSymlinksInPath isEqual:self.desktop.URLByResolvingSymlinksInPath]) return nil;
    self.clickPoint = NSEvent.mouseLocation;
    NSMenu *menu = [NSMenu new];
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:@"新建便利贴" action:@selector(createNote:) keyEquivalent:@""];
    item.target = self;
    item.image = [NSImage imageWithSystemSymbolName:@"note.text" accessibilityDescription:nil];
    [menu addItem:item];
    return menu;
}
- (void)beginObservingDirectoryAtURL:(NSURL *)url {
    os_log(OS_LOG_DEFAULT, "CyberSticky Finder observing %{public}@", url.path);
}
- (void)createNote:(id)sender {
    NSURLComponents *url = [NSURLComponents new];
    url.scheme = @"cybersticky";
    url.host = @"create";
    url.queryItems = @[[NSURLQueryItem queryItemWithName:@"x" value:[NSString stringWithFormat:@"%f", self.clickPoint.x]], [NSURLQueryItem queryItemWithName:@"y" value:[NSString stringWithFormat:@"%f", self.clickPoint.y]]];
    [[NSWorkspace sharedWorkspace] openURL:url.URL];
}
@end
