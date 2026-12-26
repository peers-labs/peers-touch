#include "bindings/bindings.h"

#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000
// Changing the WKWebView frame while WebKit reveals a focused field can
// make its scroll layer rebound even after DOM geometry has settled.
@interface PTKeyboardObstructionObserver : NSObject
+ (void)install;
@end

@implementation PTKeyboardObstructionObserver {
  __weak WKWebView *_webView;
  UIEdgeInsets _savedObscuredInsets;
}

+ (void)install {
  static PTKeyboardObstructionObserver *observer;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    observer = [[PTKeyboardObstructionObserver alloc] init];
  });
}

- (instancetype)init {
  self = [super init];
  if (self) {
    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    [center addObserver:self
               selector:@selector(keyboardWillChangeFrame:)
                   name:UIKeyboardWillChangeFrameNotification
                 object:nil];
    [center addObserver:self
               selector:@selector(keyboardWillHide:)
                   name:UIKeyboardWillHideNotification
                 object:nil];
  }
  return self;
}

- (WKWebView *)findWebViewInView:(UIView *)view {
  if ([view isKindOfClass:[WKWebView class]]) return (WKWebView *)view;
  for (UIView *subview in view.subviews) {
    WKWebView *found = [self findWebViewInView:subview];
    if (found) return found;
  }
  return nil;
}

- (WKWebView *)keyWindowWebView {
  for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) continue;
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      UIViewController *root = window.rootViewController;
      if (!window.isKeyWindow || root.presentedViewController) continue;
      WKWebView *found = [self findWebViewInView:root.viewIfLoaded];
      if (found) return found;
    }
  }
  return nil;
}

- (void)keyboardWillChangeFrame:(NSNotification *)note {
  if ([note.userInfo[UIKeyboardIsLocalUserInfoKey] isEqual:@NO]) return;

  WKWebView *webView = [self keyWindowWebView];
  if (_webView != webView) [self restoreObstruction];

  UIWindow *window = webView.window;
  NSValue *endFrame = note.userInfo[UIKeyboardFrameEndUserInfoKey];
  if (!window || !endFrame) return;

  CGRect screenFrame = endFrame.CGRectValue;
  CGRect keyboard = [window convertRect:screenFrame fromCoordinateSpace:window.screen.coordinateSpace];
  CGRect viewport = [webView convertRect:webView.bounds toView:window];
  CGRect covered = CGRectIntersection(keyboard, viewport);
  // A floating keyboard does not obscure the viewport's entire bottom edge.
  if (CGRectIsEmpty(covered) ||
      CGRectGetMaxY(covered) < CGRectGetMaxY(viewport) ||
      CGRectGetWidth(covered) < CGRectGetWidth(viewport)) {
    [self restoreObstruction];
    return;
  }

  if (@available(iOS 26.0, *)) {
    if (!_webView) {
      _webView = webView;
      _savedObscuredInsets = webView.obscuredContentInsets;
    }
    // Let WebKit resize its layout viewport without resizing its UIView or
    // adding to the keyboard inset that it already manages on its scroll view.
    UIEdgeInsets inset = _savedObscuredInsets;
    inset.bottom = MAX(inset.bottom, CGRectGetHeight(covered));
    if (!UIEdgeInsetsEqualToEdgeInsets(webView.obscuredContentInsets, inset)) {
      webView.obscuredContentInsets = inset;
    }
  }
}

- (void)restoreObstruction {
  if (@available(iOS 26.0, *)) {
    WKWebView *webView = _webView;
    if (webView && !UIEdgeInsetsEqualToEdgeInsets(webView.obscuredContentInsets, _savedObscuredInsets)) {
      webView.obscuredContentInsets = _savedObscuredInsets;
    }
  }
  _webView = nil;
}

- (void)keyboardWillHide:(NSNotification *)note {
  if (![note.userInfo[UIKeyboardIsLocalUserInfoKey] isEqual:@NO]) {
    [self restoreObstruction];
  }
}

@end
#endif

int main(int argc, char * argv[]) {
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000
	if (@available(iOS 26.0, *)) {
		[PTKeyboardObstructionObserver install];
	}
#endif
	ffi::start_app();
	return 0;
}
