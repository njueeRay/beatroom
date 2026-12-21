// Windows host for the Flutter AOT client. The Flutter engine owns rendering,
// input, accessibility and the asynchronous request to exit the application.
#ifndef WINVER
#define WINVER 0x0A00
#endif
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <flutter_windows.h>

#include <algorithm>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "runner_files.h"

// Marshal window changes to the host thread; never resize from a Dart isolate.
constexpr UINT kFullscreen = WM_APP + 3;
extern "C" __declspec(dllexport) void br_fullscreen(int active) {
  PostMessageW(beatroom::owner, kFullscreen, active != 0, 0);
}

// A drop is delivered on the host thread. Dart drains it on its UI isolate.
#include <atomic>
static std::atomic<wchar_t*> pending_drop{nullptr};
extern "C" __declspec(dllexport) const wchar_t* br_drop() {
  static std::wstring path;
  auto file = pending_drop.exchange(nullptr);
  if (!file) return nullptr;
  path.assign(file);
  delete[] file;
  return path.c_str();
}
namespace {
#ifdef BEATROOM_PREVIEW
constexpr wchar_t kTitle[] = L"Beatroom Preview";
constexpr wchar_t kWindowClass[] = L"Beatroom.Flutter.Preview.v3";
constexpr wchar_t kInstance[] = L"Local\\Beatroom.Flutter.Preview.v3";
#else
constexpr wchar_t kTitle[] = L"Beatroom";
constexpr wchar_t kWindowClass[] = L"Beatroom.Flutter.Main.v3";
constexpr wchar_t kInstance[] = L"Local\\Beatroom.Flutter.Desktop.v3";
#endif
constexpr DWORD kStyle = WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN;
constexpr UINT kActivate = WM_APP + 1;
constexpr UINT kExitReply = WM_APP + 2;
constexpr UINT_PTR kFirstFrame = 1;

FlutterDesktopViewControllerRef controller = nullptr;
HWND content = nullptr;
bool exit_pending = false;
std::atomic<bool> exit_approved{false};

bool playbackProbe() {
  return GetEnvironmentVariableW(L"BEATROOM_PLAYBACK_PROBE", nullptr, 0) > 0;
}

int fail(const wchar_t* reason) {
  if (playbackProbe()) return EXIT_FAILURE;
  MessageBoxW(nullptr, reason, kTitle, MB_OK | MB_ICONERROR);
  return EXIT_FAILURE;
}

// Keep the sole, non-inheritable handle until Windows tears down this process.
// Closing it from a destructor would also kill the runner itself. Normal exits
// let Dart finish writing and stop its service first. A crash cannot orphan it.
bool isolate_children() {
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  if (!job) return false;
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (SetInformationJobObject(job, JobObjectExtendedLimitInformation,
                              &limits, sizeof(limits)) &&
      AssignProcessToJobObject(job, GetCurrentProcess())) {
    return true;
  }
  CloseHandle(job);
  return false;
}

void activate(HWND window) {
  if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
  if (!IsWindowVisible(window)) return;
  HWND target = GetLastActivePopup(window);
  if (!IsWindowVisible(target)) target = window;
  if (!SetForegroundWindow(target)) {
    FLASHWINFO info{sizeof(FLASHWINFO), target, FLASHW_TRAY, 3, 0};
    FlashWindowEx(&info);
  }
}

bool show_existing() {
  // A second invocation may arrive before the first has created its HWND.
  for (int i = 0; i < 80; ++i) {
    if (HWND window = FindWindowW(kWindowClass, nullptr)) {
      DWORD pid = 0;
      GetWindowThreadProcessId(window, &pid);
      if (pid) AllowSetForegroundWindow(pid);
      if (PostMessageW(window, kActivate, 0, 0)) return true;
    }
    Sleep(25);
  }
  return false;
}

RECT work_area(HMONITOR monitor) {
  MONITORINFO info{};
  info.cbSize = sizeof(info);
  if (!GetMonitorInfoW(monitor, &info)) {
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &info.rcWork, 0);
  }
  return info.rcWork;
}

// Keep requested *client* sizes in Flutter logical pixels. Limit even the
// minimum frame to the actual work area on small or high-DPI monitors.
SIZE frame_size(int width, int height, UINT dpi, const RECT& area) {
  RECT frame{0, 0, MulDiv(width, dpi, 96), MulDiv(height, dpi, 96)};
  AdjustWindowRectExForDpi(&frame, kStyle, FALSE, WS_EX_APPWINDOW, dpi);
  return {std::min(frame.right - frame.left, area.right - area.left),
          std::min(frame.bottom - frame.top, area.bottom - area.top)};
}

void fit_content(HWND window) {
  if (!content || IsIconic(window)) return;
  RECT rect{};
  GetClientRect(window, &rect);
  MoveWindow(content, 0, 0, rect.right, rect.bottom, TRUE);
}

// An input-method status window may be counted as another top-level window
// by the embedder. Ask Flutter explicitly for this app's only document window.
// JSONMethodCodec returns a one-element list for a successful method call.
void request_exit(HWND window) {
  if (exit_pending || !IsWindowEnabled(window)) return;
  if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
  const auto engine = FlutterDesktopViewControllerGetEngine(controller);
  const auto messenger = FlutterDesktopEngineGetMessenger(engine);
  constexpr char payload[] = R"({"method":"System.requestAppExit","args":null})";
  exit_pending = FlutterDesktopMessengerSendWithReply(
      messenger, "flutter/platform", reinterpret_cast<const uint8_t*>(payload),
      sizeof(payload) - 1,
      [](const uint8_t* bytes, size_t length, void* handle) {
        const std::string_view result = bytes
            ? std::string_view(reinterpret_cast<const char*>(bytes), length)
            : std::string_view{};
        exit_approved = result == R"([{"response":"exit"}])";
        // Never destroy the engine inside its reply callback.
        PostMessageW(static_cast<HWND>(handle), kExitReply, 0, 0);
      }, window);
}

LRESULT CALLBACK window_proc(HWND window, UINT msg, WPARAM w, LPARAM l) {
  if (msg == kFullscreen) {
    static WINDOWPLACEMENT prior{};
    static bool fullscreen = false;
    if (fullscreen == (w != 0)) return 0;
    const UINT flags = SWP_FRAMECHANGED | SWP_NOZORDER | SWP_NOACTIVATE;
    if (w) {
      prior.length = sizeof(prior);
      MONITORINFO info{};
      info.cbSize = sizeof(info);
      if (!GetWindowPlacement(window, &prior) ||
          !GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &info)) return 0;
      if (IsZoomed(window)) ShowWindow(window, SW_RESTORE);
      SetWindowLongPtrW(window, GWL_STYLE, WS_VISIBLE | WS_POPUP | WS_CLIPCHILDREN);
      const auto& r = info.rcMonitor;
      SetWindowPos(window, nullptr, r.left, r.top, r.right-r.left, r.bottom-r.top, flags);
    } else {
      SetWindowLongPtrW(window, GWL_STYLE, WS_VISIBLE | kStyle);
      SetWindowPlacement(window, &prior);
      SetWindowPos(window, nullptr, 0, 0, 0, 0, flags | SWP_NOSIZE | SWP_NOMOVE);
    }
    fullscreen = w != 0;
    return 0;
  }
  if (msg == WM_DROPFILES) {
    HDROP drop = reinterpret_cast<HDROP>(w);
    if (DragQueryFileW(drop, 0xffffffff, nullptr, 0) == 1) {
      UINT n = DragQueryFileW(drop, 0, nullptr, 0);
      auto text = new wchar_t[n+1]();
      DragQueryFileW(drop, 0, text, n+1);
      delete[] pending_drop.exchange(text);
    }
    DragFinish(drop);
    return 0;
  }
  if (controller && msg == WM_CLOSE) {
    request_exit(window);
    return 0;
  }
  if (msg == kExitReply) {
    exit_pending = false;
    if (exit_approved.exchange(false)) DestroyWindow(window);
    return 0;
  }
  LRESULT result = 0;
  if (controller && FlutterDesktopViewControllerHandleTopLevelWindowProc(
                        controller, window, msg, w, l, &result)) {
    return result;
  }
  switch (msg) {
    case kActivate:
      activate(window);
      return 0;
    case WM_GETMINMAXINFO: {
      auto* bounds = reinterpret_cast<MINMAXINFO*>(l);
      const RECT area = work_area(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST));
      const SIZE minimum = frame_size(920, 640, GetDpiForWindow(window), area);
      bounds->ptMinTrackSize = {minimum.cx, minimum.cy};
      return 0;
    }
    case WM_DPICHANGED: {
      const auto* rect = reinterpret_cast<const RECT*>(l);
      SetWindowPos(window, nullptr, rect->left, rect->top, rect->right - rect->left,
                   rect->bottom - rect->top, SWP_NOACTIVATE | SWP_NOZORDER);
      return 0;
    }
    case WM_SIZE:
      fit_content(window);
      return 0;
    case WM_SETFOCUS:
      if (content) SetFocus(content);
      return 0;
    case WM_FONTCHANGE:
      if (controller) {
        FlutterDesktopEngineReloadSystemFonts(
            FlutterDesktopViewControllerGetEngine(controller));
      }
      break;
    case WM_TIMER:
      if (w == kFirstFrame) {
        KillTimer(window, kFirstFrame);
        if (!IsWindowVisible(window)) {
          MessageBoxW(window, L"练习室未能正常启动，请检查程序文件是否完整。",
                      kTitle, MB_OK | MB_ICONERROR);
          DestroyWindow(window);
        }
        return 0;
      }
      break;
    case WM_DESTROY:
      beatroom::owner = nullptr;
      content = nullptr;
      if (controller) {
        FlutterDesktopViewControllerDestroy(std::exchange(controller, nullptr));
      }
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(window, msg, w, l);
}

HWND create_window(HINSTANCE module) {
  WNDCLASSEXW type{};
  type.cbSize = sizeof(type);
  type.lpfnWndProc = window_proc;
  type.hInstance = module;
  type.hIcon = LoadIconW(module, MAKEINTRESOURCEW(101));
  type.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  type.lpszClassName = playbackProbe() ? L"Beatroom.Playback" : kWindowClass;
  if (!RegisterClassExW(&type)) return nullptr;

  POINT cursor{};
  GetCursorPos(&cursor);
  const auto monitor = MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST);
  const RECT area = work_area(monitor);
  const auto dpi = FlutterDesktopGetDpiForMonitor(monitor);
  const auto size = frame_size(1344, 850, dpi, area);
  HWND window = CreateWindowExW(
      WS_EX_APPWINDOW, type.lpszClassName, kTitle, kStyle,
      area.left + (area.right - area.left - size.cx) / 2,
      area.top + (area.bottom - area.top - size.cy) / 2,
      size.cx, size.cy, nullptr, nullptr, module, nullptr);
  if (window) {
    // Windows 11 caption colors. Retain system colors in high contrast mode.
    HIGHCONTRASTW high{};
    high.cbSize = sizeof(high);
    if (SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(high), &high, 0) &&
        !(high.dwFlags & HCF_HIGHCONTRASTON)) {
      constexpr DWORD caption = 35, text = 36;
      const COLORREF paper = RGB(251, 248, 241), ink = RGB(32, 36, 42);
      DwmSetWindowAttribute(window, caption, &paper, sizeof(paper));
      DwmSetWindowAttribute(window, text, &ink, sizeof(ink));
    }
  }
  return window;
}

FlutterDesktopEngineRef create_engine() {
  // The embedder resolves these paths relative to the executable, even
  // when a shortcut launches it from an unrelated working directory.
  FlutterDesktopEngineProperties props{};
  props.assets_path = L"data\\flutter_assets";
  props.icu_data_path = L"data\\icudtl.dat";
  props.aot_library_path = L"data\\app.so";
  props.ui_thread_policy = RunOnPlatformThread;
  int count = 0;
  auto** args = CommandLineToArgvW(GetCommandLineW(), &count);
  std::vector<std::string> utf8;
  for (int i = 1; args && i < count; ++i) {
    int length = WideCharToMultiByte(CP_UTF8, 0, args[i], -1, nullptr, 0, nullptr, nullptr);
    if (length > 0) {
      utf8.emplace_back(length, '\0');
      WideCharToMultiByte(CP_UTF8, 0, args[i], -1, utf8.back().data(), length, nullptr, nullptr);
    }
  }
  if (args) LocalFree(args);
  std::vector<const char*> pointers;
  for (const auto& arg : utf8) pointers.push_back(arg.c_str());
  props.dart_entrypoint_argc = static_cast<int>(pointers.size());
  props.dart_entrypoint_argv = pointers.data();
  return FlutterDesktopEngineCreate(&props);
}

bool start_flutter(HWND window) {
  RECT rect{};
  GetClientRect(window, &rect);
  auto engine = create_engine();
  if (!engine) return false;
  // Ownership of engine passes to the controller, including on failure.
  controller = FlutterDesktopViewControllerCreate(rect.right, rect.bottom, engine);
  if (!controller) return false;
  auto view = FlutterDesktopViewControllerGetView(controller);
  if (!view) return false;
  content = FlutterDesktopViewGetHWND(view);
  if (!content) return false;
  SetParent(content, window);
  if (GetParent(content) != window) return false;
  fit_content(window);
  SetTimer(window, kFirstFrame, 20000, nullptr);
  FlutterDesktopEngineSetNextFrameCallback(
      engine, [](void* data) {
        auto hwnd = static_cast<HWND>(data);
        KillTimer(hwnd, kFirstFrame);
        if (playbackProbe()) return;
        ShowWindow(hwnd, SW_SHOWNORMAL);
        SetFocus(content);
      }, window);
  FlutterDesktopViewControllerForceRedraw(controller);
  return true;
}

int run(HINSTANCE module) {
  HWND window = create_window(module);
  if (!window) return fail(L"无法创建练习室窗口。");
  DragAcceptFiles(window, TRUE);
  beatroom::owner = window;
  if (!start_flutter(window)) {
    DestroyWindow(window);
    return fail(L"无法加载练习室。请检查安装包是否完整解压。");
  }
  MSG msg{};
  int status;
  while ((status = GetMessageW(&msg, nullptr, 0, 0)) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  if (IsWindow(window)) DestroyWindow(window);
  return status == -1 ? EXIT_FAILURE : static_cast<int>(msg.wParam);
}
}  // namespace

int APIENTRY wWinMain(HINSTANCE module, HINSTANCE, LPWSTR, int) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  HANDLE instance = CreateMutexW(nullptr, FALSE, playbackProbe() ? nullptr : kInstance);
  if (!instance) return fail(L"无法确认已有练习室是否正在运行。");
  const bool duplicate = GetLastError() == ERROR_ALREADY_EXISTS;
  if (duplicate) {
    CloseHandle(instance);
    return show_existing() ? EXIT_SUCCESS : fail(L"练习室正在启动或退出，请稍后再试。");
  }
  if (!isolate_children()) return fail(L"无法管理练习室后台进程，已取消启动。");
  if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) {
    return fail(L"无法初始化 Windows 桌面服务。");
  }
  const int status = run(module);
  CoUninitialize();
  CloseHandle(instance);
  return status;
}
