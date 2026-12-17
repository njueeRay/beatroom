package app.beatroom.practice.internal;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.graphics.Insets;
import android.media.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
  private static final int PICK = 1;
  private static final ExecutorService IO = Executors.newSingleThreadExecutor();
  private WebView web;
  private OfflineClient client;
  private File root;
  private boolean busy;
  private final BroadcastReceiver noisy = new BroadcastReceiver() {
    @Override public void onReceive(Context context, Intent intent) {
      if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) interrupt();
    }
  };

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    root = new File(getNoBackupFilesDir(), "songs");
    IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, RECEIVER_NOT_EXPORTED);
    else registerReceiver(noisy, filter);
    web = new WebView(this);
    web.setBackgroundColor(Color.rgb(252, 248, 238));
    WebSettings settings = web.getSettings();
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setBlockNetworkLoads(true);
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    // A counted lead-in and a pending track switch can finish after the original tap.
    settings.setMediaPlaybackRequiresUserGesture(false);
    client = new OfflineClient(this, root);
    web.setWebViewClient(client);
    web.setWebChromeClient(new WebChromeClient());
    FrameLayout box = new FrameLayout(this);
    box.setBackgroundColor(Color.rgb(252, 248, 238));
    box.addView(web);
    if (Build.VERSION.SDK_INT >= 35) {
      box.setOnApplyWindowInsetsListener((view, insets) -> {
        Insets gaps = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime()
            | WindowInsets.Type.displayCutout());
        view.setPadding(gaps.left, gaps.top, gaps.right, gaps.bottom);
        return WindowInsets.CONSUMED;
      });
    }
    setContentView(box);
    if (Build.VERSION.SDK_INT >= 30) {
      int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
          | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
      getWindow().getInsetsController().setSystemBarsAppearance(flags, flags);
    }
    load(null);
  }

  // Chromium is the sole focus owner for media and Web Audio. A second native
  // AudioFocusRequest would revoke the WebView's focus on every play gesture.
  private void interrupt() {
    web.evaluateJavascript("globalThis.BeatroomMobile?.pause()", null);
  }

  @Override protected void onResume() {
    super.onResume();
    web.onResume();
  }

  @Override protected void onPause() {
    interrupt();
    web.onPause();
    super.onPause();
  }

  @Override protected void onDestroy() {
    unregisterReceiver(noisy);
    ((ViewGroup) web.getParent()).removeView(web);
    web.destroy();
    super.onDestroy();
  }

  void pick() {
    if (busy) return;
    interrupt();
    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
        .addCategory(Intent.CATEGORY_OPENABLE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    try { startActivityForResult(intent, PICK); }
    catch (ActivityNotFoundException e) { message("未找到系统文件选择器。"); }
  }

  @Override protected void onActivityResult(int request, int result, Intent intent) {
    super.onActivityResult(request, result, intent);
    if (request != PICK || result != RESULT_OK || busy) return;
    Uri uri = intent == null ? null : intent.getData();
    if (uri == null || !"content".equals(uri.getScheme())) message("请选择包含音轨的完整 .beatroom 文件。");
    else load(uri);
  }

  private void load(Uri uri) {
    busy = true;
    if (uri != null) message("正在校验整曲包，完成后自动打开。");
    IO.execute(() -> {
      try {
        if (!root.isDirectory() && !root.mkdir()) throw new IOException();
        Brp.recover(root);
        String key = getPreferences(MODE_PRIVATE).getString("song", null);
        if (uri != null || !Brp.id(key) || !new File(root, key + "/project.json").isFile()) {
          try (InputStream input = uri == null ? getAssets().open("demo.beatroom")
              : getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IOException();
            key = Brp.install(input, root, root.getUsableSpace());
          }
        }
        String selected = key;
        runOnUiThread(() -> {
          busy = false;
          open(selected);
        });
      } catch (IOException | RuntimeException error) {
        String reason = error instanceof Brp.Invalid ? error.getMessage()
            : "无法读取整曲包。请检查文件完整性、访问权限和设备空间。原文件保持不变。";
        runOnUiThread(() -> {
          busy = false;
          if (!isDestroyed() && !isFinishing()) {
            new AlertDialog.Builder(this).setTitle("未能打开").setMessage(reason)
                .setPositiveButton("重新选择", (dialog, which) -> pick())
                .setNeutralButton("本机曲库", (dialog, which) -> library())
                .setNegativeButton("取消", null).show();
          }
        });
      }
    });
  }

  private void message(String text) {
    Toast.makeText(this, text, Toast.LENGTH_LONG).show();
  }

  private void open(String key) {
    if (isDestroyed() || isFinishing()) return;
    interrupt();
    client.active = key;
    getPreferences(MODE_PRIVATE).edit().putString("song", key).apply();
    web.loadUrl(OfflineClient.ORIGIN + "/?song=" + key);
  }

  void library() {
    if (busy) return;
    interrupt();
    IO.execute(() -> {
      List<String> names = new ArrayList<>(), keys = new ArrayList<>();
      File[] folders = root.listFiles(f -> f.isDirectory() && Brp.id(f.getName()));
      if (folders != null) {
        Arrays.sort(folders, Comparator.comparingLong(File::lastModified).reversed());
        for (File folder : folders) {
          try {
            String title = Files.readAllLines(new File(folder, "title.txt").toPath()).get(0);
            keys.add(folder.getName());
            names.add((folder.getName().equals(client.active) ? "当前 · " : "") + title);
          } catch (IOException | IndexOutOfBoundsException ignored) { /* incomplete app-private entry */ }
        }
      }
      runOnUiThread(() -> {
        if (isDestroyed() || isFinishing()) return;
        new AlertDialog.Builder(this).setTitle("本机曲库 · 只读")
            .setItems(names.toArray(new String[0]), (dialog, i) -> open(keys.get(i)))
            .setPositiveButton("导入整曲包", (dialog, i) -> pick())
            .setNegativeButton("返回", null).show();
      });
    });
  }
}
