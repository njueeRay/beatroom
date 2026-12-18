package app.beatroom.practice.internal;

import android.net.Uri;
import android.webkit.*;
import java.io.*;
import java.util.*;

/** A fixed HTTPS origin for localStorage and same-origin media. Never opens a socket. */
final class OfflineClient extends WebViewClient {
  static final String ORIGIN = "https://beatroom.invalid";
  private final MainActivity host;
  private final File root;
  volatile String active;

  OfflineClient(MainActivity host, File root) {
    this.host = host;
    this.root = root;
  }

  private boolean local(Uri uri) {
    return "https".equals(uri.getScheme()) && "beatroom.invalid".equals(uri.getEncodedAuthority());
  }

  @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
    Uri uri = request.getUrl();
    if (request.isForMainFrame() && request.hasGesture() && local(uri)) {
      if ("/import".equals(uri.getPath())) host.pick();
      else if ("/library.html".equals(uri.getPath())) host.library();
    }
    return true;
  }

  private static WebResourceResponse error(int code) {
    return new WebResourceResponse("text/plain", "UTF-8", code, "Unavailable", null, new ByteArrayInputStream(new byte[0]));
  }

  @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
    Uri uri = request.getUrl();
    if (!local(uri) || !"GET".equals(request.getMethod())) return error(403);
    String path = uri.getEncodedPath(), song = active;
    if (path == null || song == null) return error(404);
    Map<String, String> headers = new HashMap<>();
    headers.put("Cache-Control", "no-store");
    headers.put("X-Content-Type-Options", "nosniff");
    headers.put("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; "
        + "object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'; frame-ancestors 'none'");
    try {
      if (path.matches("/[a-zA-Z0-9-]+\\.(css|js|svg|png)")) {
        String mime = path.endsWith(".css") ? "text/css" : path.endsWith(".js") ? "text/javascript"
            : path.endsWith(".png") ? "image/png" : "image/svg+xml";
        return new WebResourceResponse(mime, null, 200, "OK", headers, host.getAssets().open("web" + path));
      }
      if (!("song=" + song).equals(uri.getEncodedQuery())) return error(404);
      if (path.equals("/")) return new WebResourceResponse("text/html", "UTF-8", 200, "OK",
          headers, host.getAssets().open("web/index.html"));
      File directory = new File(root, song);
      if (path.equals("/api/project")) {
        return new WebResourceResponse("application/json", "UTF-8", 200, "OK",
            headers, new FileInputStream(new File(directory, "project.json")));
      }
      for (String track : Brp.TRACKS) {
        if (!path.equals("/audio/" + track)) continue;
        String range = null;
        for (Map.Entry<String, String> field : request.getRequestHeaders().entrySet()) {
          if (field.getKey().equalsIgnoreCase("Range")) range = field.getValue();
        }
        WaveRange body = WaveRange.open(new File(directory, track), range);
        if (body == null) return error(416);
        headers.put("Accept-Ranges", "bytes");
        headers.put("Content-Length", Long.toString(body.end - body.start + 1));
        if (range == null) return new WebResourceResponse("audio/wav", null, 200, "OK", headers, body);
        headers.put("Content-Range", "bytes " + body.start + "-" + body.end + "/" + body.size);
        return new WebResourceResponse("audio/wav", null, 206, "Partial Content", headers, body);
      }
    } catch (IOException error) {
      return error(503);
    }
    return error(404);
  }
}
