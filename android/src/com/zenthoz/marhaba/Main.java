package com.zenthoz.marhaba;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.*;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The restaurant's own web system in a window of its own, plus the one thing a browser cannot do: print by itself. */
public class Main extends Activity {
  static final int VERSION = 1;
  private WebView web; private String origin; private volatile String at = ""; private ValueCallback<Uri[]> files; private GeolocationPermissions.Callback place; private String placeOf;
  private final ExecutorService hands = Executors.newCachedThreadPool(); private final Map<String, JSONObject> seen = Collections.synchronizedMap(new LinkedHashMap<String, JSONObject>()); private final List<NsdManager.DiscoveryListener> ears = new ArrayList<>();

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b); origin = getString(R.string.origin); getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    web = new WebView(this); web.setBackgroundColor(0xFF6B0F26); setContentView(web, new ViewGroup.LayoutParams(-1, -1));
    WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setGeolocationEnabled(true); s.setTextZoom(100); s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    s.setUserAgentString(s.getUserAgentString() + " MarhabaApp/" + VERSION);
    web.addJavascriptInterface(new Bridge(), "MarhabaApp"); web.setWebViewClient(new Pages()); web.setWebChromeClient(new Asks());
    web.setDownloadListener(new DownloadListener() { @Override public void onDownloadStart(String url, String agent, String how, String type, long size) { download(url, how, type); } });
    if (tooOld()) say("This tablet needs one update", "Open the Play Store and update Android System WebView (or Chrome). Then open this app again.", "https://play.google.com/store/apps/details?id=com.google.android.webview", "Open the Play Store");
    else if (b == null || web.restoreState(b) == null) web.loadUrl(origin + "/");
    WebView.setWebContentsDebuggingEnabled(getResources().getBoolean(R.bool.plain)); // only in builds for testing
    listen(); Station.go(this);
  }
  @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
  @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
  @Override protected void onDestroy() { NsdManager m = (NsdManager) getSystemService(NSD_SERVICE); for (NsdManager.DiscoveryListener l : ears) try { m.stopServiceDiscovery(l); } catch (RuntimeException e) { /* it never began */ } hands.shutdown(); web.destroy(); super.onDestroy(); }
  @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); }
  /** Android's own page viewer is updated through the Play Store. A very old one cannot show the system. */
  private static boolean tooOld() { try { return Integer.parseInt(WebView.getCurrentWebViewPackage().versionName.split("\\.")[0]) < 111; } catch (RuntimeException e) { return false; } }
  private void say(String head, String text, String to, String button) { at = ""; web.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='font:20px sans-serif;background:#6B0F26;color:#fff;display:grid;place-content:center;gap:20px;height:90vh;text-align:center;padding:0 24px'><b>" + head + "</b><span>" + text + "</span><a href='" + to + "' style='background:#fff;color:#6B0F26;padding:16px;border-radius:12px;text-decoration:none'>" + button + "</a>", "text/html", "utf-8", null); }
  private boolean ours(String url) { return url != null && (url.equals(origin) || url.startsWith(origin + "/")); }
  private void outside(Uri u) { String k = String.valueOf(u.getScheme()); if (!Arrays.asList("https", "http", "tel", "mailto", "sms", "geo", "whatsapp").contains(k)) return; try { startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (ActivityNotFoundException e) { Toast.makeText(this, "No app on this device opens this", Toast.LENGTH_LONG).show(); } }

  private final class Pages extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { String u = r.getUrl().toString(); if (ours(u) && !u.endsWith(".apk")) return false; if (r.isForMainFrame()) outside(r.getUrl()); return true; }
    @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap i) { at = url; }
    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
      if (r.isForMainFrame()) say("No internet", "The first time, this device needs the internet. Check the Wi-Fi.", origin + "/", "Try again");
    }
    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
  }
  private final class Asks extends WebChromeClient {
    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> back, FileChooserParams p) { if (files != null) files.onReceiveValue(null); files = back; try { startActivityForResult(p.createIntent(), 1); } catch (ActivityNotFoundException e) { files = null; return false; } return true; }
    @Override public void onGeolocationPermissionsShowPrompt(String from, GeolocationPermissions.Callback back) {
      if (!ours(from)) { back.invoke(from, false, false); return; }
      if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) { back.invoke(from, true, false); return; }
      place = back; placeOf = from; requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, 2);
    }
  }
  @Override protected void onActivityResult(int n, int r, Intent d) { if (n == 1 && files != null) { files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r, d)); files = null; } }
  @Override public void onRequestPermissionsResult(int n, String[] p, int[] r) { boolean ok = false; for (int x : r) ok |= x == PackageManager.PERMISSION_GRANTED; if (n == 2 && place != null) { place.invoke(placeOf, ok, false); place = null; } if (n == 3 && ok) web.evaluateJavascript("window.dispatchEvent(new Event('marhaba-look'))", null); }

  /** Printers that announce themselves on the Wi-Fi. Many simple ones do not; their address is typed once. */
  private void listen() {
    final NsdManager m = (NsdManager) getSystemService(NSD_SERVICE); if (m == null) return;
    NsdManager.DiscoveryListener l = new NsdManager.DiscoveryListener() {
      @Override public void onServiceFound(NsdServiceInfo i) { try { m.resolveService(i, new NsdManager.ResolveListener() {
        @Override public void onResolveFailed(NsdServiceInfo x, int e) { }
        @Override public void onServiceResolved(NsdServiceInfo x) { try { if (x.getHost() instanceof java.net.Inet4Address) seen.put(x.getServiceName(), new JSONObject().put("host", x.getHost().getHostAddress()).put("port", x.getPort()).put("name", x.getServiceName())); } catch (JSONException e) { /* not a printer to show */ } }
      }); } catch (RuntimeException e) { /* busy with another one */ } }
      @Override public void onServiceLost(NsdServiceInfo i) { seen.remove(i.getServiceName()); }
      @Override public void onDiscoveryStarted(String t) { } @Override public void onDiscoveryStopped(String t) { } @Override public void onStartDiscoveryFailed(String t, int e) { } @Override public void onStopDiscoveryFailed(String t, int e) { }
    };
    try { m.discoverServices("_pdl-datastream._tcp", NsdManager.PROTOCOL_DNS_SD, l); ears.add(l); } catch (RuntimeException e) { /* no Wi-Fi yet */ }
  }
  private void download(String url, String how, String type) {
    if (!ours(url)) return; DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url)); String c = CookieManager.getInstance().getCookie(url); if (c != null) r.addRequestHeader("Cookie", c); String name = URLUtil.guessFileName(url, how, type);
    r.setMimeType(type).setTitle(name).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
    if (Build.VERSION.SDK_INT >= 29) r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name); else r.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
    ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r); Toast.makeText(this, "Saving " + name, Toast.LENGTH_LONG).show();
  }
  private void saveFile(String name, String type, byte[] d) throws IOException {
    name = name.replaceAll("[\\\\/:*?\"<>|]", " ");
    if (Build.VERSION.SDK_INT >= 29) { ContentValues v = new ContentValues(); v.put(MediaStore.MediaColumns.DISPLAY_NAME, name); v.put(MediaStore.MediaColumns.MIME_TYPE, type); Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v); if (u == null) throw new IOException("The file could not be saved"); OutputStream o = getContentResolver().openOutputStream(u); o.write(d); o.close(); }
    else { FileOutputStream o = new FileOutputStream(new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name)); o.write(d); o.close(); }
  }

  /** What the web page may ask for. Only the restaurant's own page is ever open here, and that is checked again. */
  final class Bridge {
    @JavascriptInterface public int version() { return VERSION; }
    @JavascriptInterface public void call(final String id, final String path, final String body) {
      if (!ours(at)) return;
      hands.execute(new Runnable() { @Override public void run() {
        JSONObject a; boolean ok = true;
        try { a = answer(path, body == null || body.isEmpty() ? new JSONObject() : new JSONObject(body)); }
        catch (Exception e) { ok = false; a = new JSONObject(); try { a.put("error", e instanceof IOException && e.getMessage() != null ? e.getMessage() : "This did not work. Try again.").put("unsent", e instanceof Printing.Unsent); } catch (JSONException x) { /* a text always fits */ } }
        final String js = "window.marhabaAnswer&&window.marhabaAnswer(" + JSONObject.quote(id) + "," + ok + "," + a.toString().replace("\u2028", " ").replace("\u2029", " ") + ")";
        runOnUiThread(new Runnable() { @Override public void run() { if (!isDestroyed()) web.evaluateJavascript(js, null); } });
      } });
    }
  }
  private JSONObject answer(String path, final JSONObject b) throws Exception {
    JSONObject ok = new JSONObject().put("ok", true);
    if (path.equals("/printers")) { JSONObject r = Printing.look(this); JSONArray w = new JSONArray(); synchronized (seen) { for (JSONObject x : seen.values()) w.put(x); } String maker = Build.MANUFACTURER == null || Build.MANUFACTURER.isEmpty() ? "" : Build.MANUFACTURER.substring(0, 1).toUpperCase(Locale.ROOT) + Build.MANUFACTURER.substring(1); return r.put("version", VERSION).put("wifi", w).put("station", Station.kept(this).getString("id", "")).put("device", (maker + " " + Build.MODEL).trim()); }
    if (path.equals("/print")) { Printing.print(getApplicationContext(), b); return ok; }
    if (path.equals("/station")) {
      Station.kept(this).edit().putString("id", b.getString("id")).putString("token", b.getString("token")).commit();
      runOnUiThread(new Runnable() { @Override public void run() {
        Station.go(Main.this); if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 4);
        if (!((PowerManager) getSystemService(POWER_SERVICE)).isIgnoringBatteryOptimizations(getPackageName())) try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); } catch (ActivityNotFoundException e) { /* this tablet has no such question */ }
      } }); return ok;
    }
    if (path.equals("/remove")) { Station.end(this); return ok; }
    if (path.equals("/bluetooth")) { runOnUiThread(new Runnable() { @Override public void run() { if (!Printing.mayBluetooth(Main.this)) requestPermissions(new String[] { Manifest.permission.BLUETOOTH_CONNECT }, 3); else try { startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); } catch (ActivityNotFoundException e) { /* none */ } } }); return ok; }
    if (path.equals("/page")) { runOnUiThread(new Runnable() { @Override public void run() { ((PrintManager) getSystemService(PRINT_SERVICE)).print("Marhaba bill", web.createPrintDocumentAdapter("Marhaba bill"), new PrintAttributes.Builder().setMinMargins(PrintAttributes.Margins.NO_MARGINS).build()); } }); return ok; }
    if (path.equals("/save")) { saveFile(b.getString("name"), b.getString("type"), Base64.decode(b.getString("data"), Base64.DEFAULT)); return ok; }
    throw new IOException("This app is too old for that. Update it in Settings, Printing.");
  }
}
