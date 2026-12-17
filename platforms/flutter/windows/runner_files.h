// The caller copies the UTF-16 result before the next call. A cancelled
// dialog returns nullptr with br_file_error() == 0. No path is written here.
#pragma once

#include <shobjidl.h>
#include <wrl/client.h>

#include <atomic>
#include <memory>
#include <string>

namespace beatroom {
inline std::atomic<HWND> owner{};
inline std::atomic_flag selecting = ATOMIC_FLAG_INIT;
// A Dart isolate may switch worker threads between successive FFI calls.
// Keep the result alive after that thread returns to the pool.
inline std::wstring selected;
inline std::atomic<HRESULT> file_result{S_OK};

inline HRESULT choose(HWND window, bool save, const wchar_t* name,
                      const wchar_t* extensions) {
  using Microsoft::WRL::ComPtr;
  ComPtr<IFileDialog> dialog;
  HRESULT hr = CoCreateInstance(save ? CLSID_FileSaveDialog : CLSID_FileOpenDialog,
                                nullptr, CLSCTX_INPROC_SERVER, IID_IFileDialog,
                                reinterpret_cast<void**>(dialog.GetAddressOf()));
  if (FAILED(hr)) return hr;

  FILEOPENDIALOGOPTIONS options{};
  hr = dialog->GetOptions(&options);
  if (FAILED(hr)) return hr;
  options |= FOS_NOCHANGEDIR | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST |
             FOS_DONTADDTORECENT;
  options |= save ? FOS_OVERWRITEPROMPT | FOS_STRICTFILETYPES : FOS_FILEMUSTEXIST;
  hr = dialog->SetOptions(options);
  if (FAILED(hr)) return hr;

  std::wstring pattern = extensions && *extensions ? extensions : L"*.*";
  const COMDLG_FILTERSPEC filter{pattern.c_str(), pattern.c_str()};
  hr = dialog->SetFileTypes(1, &filter);
  if (FAILED(hr)) return hr;
  if (save && pattern.rfind(L"*.", 0) == 0 && pattern != L"*.*") {
    const auto ext = pattern.substr(2, pattern.find(L';') - 2);
    hr = dialog->SetDefaultExtension(ext.c_str());
    if (FAILED(hr)) return hr;
  }
  if (name && *name) {
    hr = dialog->SetFileName(name);
    if (FAILED(hr)) return hr;
  }

  hr = dialog->Show(window);
  if (FAILED(hr)) return hr;
  ComPtr<IShellItem> item;
  hr = dialog->GetResult(item.GetAddressOf());
  if (FAILED(hr)) return hr;
  PWSTR path = nullptr;
  hr = item->GetDisplayName(SIGDN_FILESYSPATH, &path);
  std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> result(path, CoTaskMemFree);
  if (FAILED(hr)) return hr;
  if (!path || !*path) return E_FAIL;
  selected.assign(path);
  return S_OK;
}
}  // namespace beatroom

extern "C" __declspec(dllexport) const wchar_t* br_file(
    int save, const wchar_t* default_name, const wchar_t* extensions) {
  using namespace beatroom;
  HWND window = owner.load();
  if (!window || selecting.test_and_set()) {
    file_result = HRESULT_FROM_WIN32(ERROR_BUSY);
    return nullptr;
  }
  // A Dart worker may call from its own thread. Balance COM even when the
  // calling thread was already initialized as an STA by the main runner.
  HRESULT status = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  if (SUCCEEDED(status)) {
    try {
      status = choose(window, save != 0, default_name, extensions);
    } catch (...) {
      status = E_OUTOFMEMORY;
    }
    CoUninitialize();
  }
  file_result = status;
  selecting.clear();
  return status == S_OK ? selected.c_str() : nullptr;
}

extern "C" __declspec(dllexport) uint32_t br_file_error() {
  const HRESULT code = beatroom::file_result.load();
  return code == HRESULT_FROM_WIN32(ERROR_CANCELLED) ? 0 : static_cast<uint32_t>(code);
}
