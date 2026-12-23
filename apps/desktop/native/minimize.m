// Minimizing without a Dock item (A2036): macOS gives every minimized window a
// thumbnail in the Dock unless its "Minimize windows into application icon" is on, and an app
// has no switch for itself. So a watched window's `miniaturize:`, where the yellow button, ⌘M,
// a double-clicked title bar and Electron's own `minimize()` all end, takes the window off the
// screen instead, and tells the main process, which brings it back (src/dock-minimize.ts).
//
// macOS still minimizes a window itself when its own setting already sends windows into the
// app's icon (nothing is added to the Dock, and its animation is kept), and one in full screen.
//
// Built by scripts/build-minimize-addon.mjs into dist/native/minimize.node: Node-API only, so one
// build works with every Electron.
#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>
#include <node_api.h>

typedef void (*Action)(id, SEL, id);

// The key a watched window's id is kept under; its address is what matters.
static char kWindowId;
static Class watchedClass = Nil;
static Action systemMiniaturize = NULL;
static Action systemMiniaturizeAll = NULL;
static napi_threadsafe_function minimized = NULL;

static BOOL dockMinimizesIntoIcon(void) {
  CFStringRef dock = CFSTR("com.apple.dock");
  CFPreferencesAppSynchronize(dock);
  return CFPreferencesGetAppBooleanValue(CFSTR("minimize-to-application"), dock, NULL);
}

static void miniaturize(id self, SEL command, id sender) {
  NSWindow *window = self;
  NSNumber *windowId = objc_getAssociatedObject(window, &kWindowId);
  BOOL fullScreen = (window.styleMask & NSWindowStyleMaskFullScreen) != 0;
  if (windowId == nil || fullScreen || dockMinimizesIntoIcon()) {
    systemMiniaturize(self, command, sender);
    return;
  }
  if (!window.visible) return;
  [window orderOut:nil];
  napi_call_threadsafe_function(minimized, (void *)windowId.integerValue, napi_tsfn_nonblocking);
}

// Window → Minimize All and Option with the yellow button: macOS sends these windows to the Dock
// without asking each one, so ask them.
static void miniaturizeAll(id self, SEL command, id sender) {
  if (dockMinimizesIntoIcon()) {
    systemMiniaturizeAll(self, command, sender);
    return;
  }
  // Back to front, so the window that was in front is the one minimized last.
  for (NSWindow *window in [NSApp orderedWindows].reverseObjectEnumerator) {
    if (window.visible && (window.styleMask & NSWindowStyleMaskMiniaturizable)) {
      [window miniaturize:sender];
    }
  }
}

// Replaces `selector` in `target`, and returns what it did before.
static Action replace(Class target, SEL selector, Action with) {
  Action before = (Action)class_getMethodImplementation(target, selector);
  class_replaceMethod(target, selector, (IMP)with, "v@:@");
  return before;
}

// Runs on the main process's own loop, so never in the middle of AppKit's event.
static void tellMain(napi_env env, napi_value callback, void *context, void *data) {
  if (env == NULL) return;
  napi_value undefined, windowId;
  napi_get_undefined(env, &undefined);
  napi_create_int64(env, (int64_t)(intptr_t)data, &windowId);
  napi_call_function(env, undefined, callback, 1, &windowId, NULL);
}

static napi_value fail(napi_env env, const char *message) {
  napi_throw_error(env, NULL, message);
  return NULL;
}

// start(callback): `callback(id)` runs after a watched window was minimized.
static napi_value start(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value callback, name;
  napi_get_cb_info(env, info, &count, &callback, NULL, NULL);
  if (minimized != NULL) return fail(env, "already started");
  napi_create_string_utf8(env, "penmoss-minimize", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, callback, NULL, name, 0, 1, NULL, NULL, NULL, tellMain,
                                      &minimized) != napi_ok) {
    return fail(env, "no callback");
  }
  // It never keeps the app from quitting.
  napi_unref_threadsafe_function(env, minimized);
  return NULL;
}

// watch(handle, id): the window behind `getNativeWindowHandle()` minimizes without a Dock item.
static napi_value watch(napi_env env, napi_callback_info info) {
  size_t count = 2, length = 0;
  napi_value args[2];
  void *bytes = NULL;
  int64_t windowId = 0;
  napi_get_cb_info(env, info, &count, args, NULL, NULL);
  if (minimized == NULL) return fail(env, "not started");
  if (napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || length != sizeof(void *) ||
      napi_get_value_int64(env, args[1], &windowId) != napi_ok) {
    return fail(env, "watch(handle, id)");
  }
  NSView *view = (__bridge NSView *)(*(void **)bytes);
  NSWindow *window = view.window;
  if (window == nil) return fail(env, "no window");
  // `class`, not object_getClass: a window AppKit observes is of a subclass made as it runs.
  Class windowClass = [window class];
  if (watchedClass == Nil) {
    systemMiniaturize = replace(windowClass, @selector(miniaturize:), miniaturize);
    systemMiniaturizeAll = replace([NSApp class], @selector(miniaturizeAll:), miniaturizeAll);
    watchedClass = windowClass;
  } else if (![window isKindOfClass:watchedClass]) {
    return fail(env, "another kind of window");
  }
  objc_setAssociatedObject(window, &kWindowId, @(windowId), OBJC_ASSOCIATION_RETAIN);
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value function;
  napi_create_function(env, "start", NAPI_AUTO_LENGTH, start, NULL, &function);
  napi_set_named_property(env, exports, "start", function);
  napi_create_function(env, "watch", NAPI_AUTO_LENGTH, watch, NULL, &function);
  napi_set_named_property(env, exports, "watch", function);
  return exports;
}
