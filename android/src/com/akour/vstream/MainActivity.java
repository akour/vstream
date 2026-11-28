package com.akour.vstream;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import java.util.ArrayList;
import java.util.List;

/**
 * vStream remote: the studio (served by vStream on the Steam Deck or the laptop) in an
 * app of its own. Full screen, the screen stays on while a stream runs, Back closes
 * sheets and goes back to Scenes, the phone's mic works when you start a stream from it,
 * and file pickers work for uploads. Links to other sites (YouTube Studio, sign-in pages)
 * open in the browser. The studio address is saved; the first launch asks for it.
 */
public class MainActivity extends Activity {
  static final String PREFS = "vstream";
  static final String KEY_ADDRESS = "studio";
  /** Your Steam Deck over Tailscale: offered on the first launch. */
  static final String DEFAULT_ADDRESS = "https://steamdeck.taila59dda.ts.net/";
  static final String PAGE = "file:///android_asset/app.html";
  static final int REQ_FILES = 41, REQ_MIC = 42;

  private WebView web;
  private SharedPreferences prefs;
  private String address; // the studio's origin, with a trailing slash
  private String lastError = "";
  private ValueCallback<Uri[]> filesCallback;
  private PermissionRequest pendingPermission;
  private String[] pendingResources = new String[0];

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
    address = prefs.getString(KEY_ADDRESS, null);

    // Edge to edge: the studio's own dark background runs under the bars; the padding keeps
    // it clear of the status bar, the gesture bar, the camera cutout and the keyboard.
    getWindow().setDecorFitsSystemWindows(false);
    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(0xFF0B0C0F);
    root.setOnApplyWindowInsetsListener((v, insets) -> {
      Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
      v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
      return WindowInsets.CONSUMED;
    });

    web = new WebView(this);
    web.setBackgroundColor(0xFF0B0C0F);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setSupportMultipleWindows(true); // window.open → the browser (see onCreateWindow)
    s.setAllowFileAccess(false);
    s.setUserAgentString(s.getUserAgentString() + " vStreamApp/" + BuildInfo.VERSION);
    web.addJavascriptInterface(new Bridge(), "vstreamApp");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
    root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    setContentView(root);

    getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);

    if (saved != null && web.restoreState(saved) != null) return;
    open();
  }

  private void open() {
    if (address == null) web.loadUrl(PAGE + "#setup");
    else web.loadUrl(address);
  }

  /** Back: the studio closes a sheet or goes back to Scenes first; otherwise the app goes to the background (it keeps running). */
  private void back() {
    if (web.getUrl() != null && web.getUrl().startsWith(PAGE)) {
      if (address != null && web.getUrl().endsWith("#setup")) { web.loadUrl(address); return; }
      moveTaskToBack(true);
      return;
    }
    web.evaluateJavascript("(window.vstreamBack && window.vstreamBack()) ? 1 : 0", (r) -> {
      if (!"1".equals(r)) moveTaskToBack(true);
    });
  }

  private boolean isStudio(Uri u) {
    if (address == null || u == null) return false;
    Uri a = Uri.parse(address);
    return a.getScheme() != null && a.getScheme().equals(u.getScheme()) && a.getHost() != null && a.getHost().equalsIgnoreCase(u.getHost()) && a.getPort() == u.getPort();
  }

  private void openOutside(Uri u) {
    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
  }

  private class Client extends WebViewClient {
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
      Uri u = req.getUrl();
      if ("file".equals(u.getScheme()) || isStudio(u)) return false;
      openOutside(u); // other sites: the browser
      return true;
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
      if (!req.isForMainFrame() || "file".equals(req.getUrl().getScheme())) return;
      lastError = String.valueOf(err.getDescription());
      view.loadUrl(PAGE + "#offline");
    }
  }

  private class Chrome extends WebChromeClient {
    /** window.open (sign-in pages, "Open on YouTube"): hand the address to the browser. */
    @Override
    public boolean onCreateWindow(WebView view, boolean dialog, boolean userGesture, Message result) {
      WebView catcher = new WebView(MainActivity.this);
      catcher.setWebViewClient(new WebViewClient() {
        boolean done;
        void hand(Uri u) {
          if (done) return;
          done = true;
          android.util.Log.i("vstream", "new window: " + u + " studio=" + isStudio(u));
          if (isStudio(u) && u.getPath() != null && u.getPath().endsWith("/api/youtube/connect")) youtubeSignIn(u);
          else openOutside(u);
          catcher.post(catcher::destroy);
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { hand(r.getUrl()); return true; }
        @Override public void onPageStarted(WebView v, String url, Bitmap icon) { hand(Uri.parse(url)); v.stopLoading(); }
      });
      ((WebView.WebViewTransport) result.obj).setWebView(catcher);
      result.sendToTarget();
      return true;
    }

    /** The studio asks for the mic (a stream from the phone) or the camera (a layer shows this phone): ask Android once, then let it through. */
    @Override
    public void onPermissionRequest(PermissionRequest req) {
      runOnUiThread(() -> {
        if (!isStudio(req.getOrigin())) { req.deny(); return; }
        List<String> grant = new ArrayList<>();
        List<String> ask = new ArrayList<>();
        for (String r : req.getResources()) {
          String perm = PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) ? Manifest.permission.RECORD_AUDIO
              : PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) ? Manifest.permission.CAMERA : null;
          if (perm == null) continue;
          grant.add(r);
          if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) ask.add(perm);
        }
        if (grant.isEmpty()) { req.deny(); return; }
        if (ask.isEmpty()) { req.grant(grant.toArray(new String[0])); return; }
        if (pendingPermission != null) pendingPermission.deny();
        pendingPermission = req;
        pendingResources = grant.toArray(new String[0]);
        requestPermissions(ask.toArray(new String[0]), REQ_MIC);
      });
    }

    /** Image and video uploads. */
    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
      if (filesCallback != null) filesCallback.onReceiveValue(null);
      filesCallback = callback;
      try {
        startActivityForResult(params.createIntent(), REQ_FILES);
      } catch (Exception e) {
        filesCallback = null;
        return false;
      }
      return true;
    }
  }

  /**
   * Signing in to YouTube from the phone. Google sends the browser back to the studio's own
   * loopback address (http://127.0.0.1:4410/…, a "Desktop app" sign-in), which on a phone is the
   * phone itself, where nothing answers. So for the few minutes of the sign-in the app answers
   * there: it passes Google's reply on to the studio, then offers the way back to the app.
   */
  private void youtubeSignIn(Uri connect) {
    new Thread(() -> {
      try {
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(connect.toString()).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        String google = c.getHeaderField("Location");
        c.disconnect();
        android.util.Log.i("vstream", "sign-in: studio answered " + c.getResponseCode() + " → " + google);
        if (google == null) { openOutside(connect); return; } // the studio shows its own message
        Uri g = Uri.parse(google);
        Uri back = Uri.parse(g.getQueryParameter("redirect_uri") == null ? "" : g.getQueryParameter("redirect_uri"));
        if (!"127.0.0.1".equals(back.getHost()) || back.getPort() <= 0) { openOutside(g); return; }
        java.net.ServerSocket server = new java.net.ServerSocket(back.getPort(), 4, java.net.InetAddress.getByName("127.0.0.1"));
        server.setSoTimeout(5 * 60 * 1000); // give up after five minutes
        runOnUiThread(() -> openOutside(g));
        try {
          while (true) {
            try (java.net.Socket s = server.accept()) {
              java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(s.getInputStream(), "UTF-8"));
              String line = in.readLine(); // GET /oauth/youtube/callback?code=…&state=… HTTP/1.1
              String path = line == null ? "" : line.split(" ").length > 1 ? line.split(" ")[1] : "";
              java.io.OutputStream out = s.getOutputStream();
              if (!path.startsWith(back.getPath())) { reply(out, 404, "Not here."); continue; }
              // Send the browser on to the studio with Google's reply. (The app can't make that request itself:
              // it's in the background now, and Android cuts background apps off the network.)
              String query = path.contains("?") ? path.substring(path.indexOf('?') + 1) : "";
              String to = address + "oauth/youtube/callback?" + query;
              out.write(("HTTP/1.1 302 Found\r\nLocation: " + to + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
              out.flush();
              android.util.Log.i("vstream", "sign-in: sent the browser on to the studio");
              break;
            }
          }
        } finally {
          server.close();
        }
      } catch (Exception e) {
        android.util.Log.e("vstream", "sign-in helper failed: " + e);
        runOnUiThread(() -> openOutside(connect));
      }
    }).start();
  }

  private static void reply(java.io.OutputStream out, int status, String message) throws java.io.IOException {
    String html = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>vStream</title>"
        + "<body style='margin:0;background:#0B0C0F;color:#F1F1EE;font:18px/1.5 system-ui;display:grid;place-items:center;min-height:100vh;text-align:center'>"
        + "<main style='padding:24px'><p>" + message + "</p>"
        + "<a href='intent://open#Intent;scheme=vstream;package=com.akour.vstream;end' style='display:inline-block;margin-top:12px;padding:14px 22px;border-radius:12px;background:#FFB01F;color:#1C1300;font-weight:700;text-decoration:none'>Back to vStream</a></main>"
        + "<script>setTimeout(function(){location.href='intent://open#Intent;scheme=vstream;package=com.akour.vstream;end'},600)</script></body>";
    byte[] body = html.getBytes("UTF-8");
    out.write(("HTTP/1.1 " + status + " OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
    out.write(body);
    out.flush();
  }

  @Override
  public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
    if (code != REQ_MIC || pendingPermission == null) return;
    boolean all = results.length > 0;
    for (int r : results) all &= r == PackageManager.PERMISSION_GRANTED;
    if (all) pendingPermission.grant(pendingResources);
    else pendingPermission.deny();
    pendingPermission = null;
  }

  @Override
  protected void onActivityResult(int code, int result, Intent data) {
    if (code == REQ_FILES && filesCallback != null) {
      filesCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
      filesCallback = null;
      return;
    }
    super.onActivityResult(code, result, data);
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  @Override
  protected void onDestroy() {
    web.destroy();
    super.onDestroy();
  }

  /** What the studio and the setup page can ask of the app (window.vstreamApp). */
  private class Bridge {
    /** The studio says a stream is running (or not): keep the screen on meanwhile. */
    @JavascriptInterface
    public void keepAwake(boolean on) {
      runOnUiThread(() -> {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }

    @JavascriptInterface public String address() { return address != null ? address : ""; }
    @JavascriptInterface public String defaultAddress() { return DEFAULT_ADDRESS; }
    @JavascriptInterface public String lastError() { return lastError; }
    @JavascriptInterface public String version() { return BuildInfo.VERSION; }

    /** Saves the studio address (http or https only) and opens it. */
    @JavascriptInterface
    public String connect(String raw) {
      String a = raw == null ? "" : raw.trim();
      if (!a.matches("(?i)^https?://.*")) a = "https://" + a;
      Uri u = Uri.parse(a);
      if (u.getHost() == null || u.getHost().isEmpty() || !("http".equalsIgnoreCase(u.getScheme()) || "https".equalsIgnoreCase(u.getScheme()))) return "That doesn't look like an address.";
      String origin = u.getScheme().toLowerCase() + "://" + u.getHost().toLowerCase() + (u.getPort() > 0 ? ":" + u.getPort() : "") + "/";
      address = origin;
      prefs.edit().putString(KEY_ADDRESS, origin).apply();
      runOnUiThread(() -> web.loadUrl(origin));
      return "";
    }

    @JavascriptInterface public void retry() { runOnUiThread(MainActivity.this::open); }
    @JavascriptInterface public void changeAddress() { runOnUiThread(() -> web.loadUrl(PAGE + "#setup")); }

    @JavascriptInterface
    public boolean openTailscale() {
      Intent i = getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn");
      if (i == null) return false;
      runOnUiThread(() -> startActivity(i));
      return true;
    }
  }
}
