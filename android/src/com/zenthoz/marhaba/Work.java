package com.zenthoz.marhaba;

import android.content.Context;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/** Prints what other phones and tablets of the restaurant left for this one, each paper once. */
class Work {
  static final class Removed extends IOException { Removed() { super("Removed"); } }
  private final Context c; private final String origin, token; private final Set<String> printed = new LinkedHashSet<>(); private Line line; volatile boolean going = true, on = false; private long next = 0; private final Object bell = new Object();
  Work(Context c, String origin, String token) { this.c = c; this.origin = origin; this.token = token; }
  /** What the notification says. */
  void said(boolean on) { }

  private JSONObject ask(String path, JSONObject body) throws IOException, JSONException {
    HttpURLConnection k = (HttpURLConnection) new URL(origin + "/api/print/" + path).openConnection();
    try {
      k.setConnectTimeout(10000); k.setReadTimeout(20000); k.setUseCaches(false); k.setRequestProperty("Authorization", "Bearer " + token);
      if (body != null) { k.setRequestMethod("POST"); k.setDoOutput(true); k.setRequestProperty("Content-Type", "application/json"); OutputStream o = k.getOutputStream(); o.write(body.toString().getBytes("UTF-8")); o.close(); }
      int code = k.getResponseCode(); if (code == 401) throw new Removed(); if (code != 200) throw new IOException("Answer " + code);
      InputStream in = k.getInputStream(); ByteArrayOutputStream all = new ByteArrayOutputStream(); byte[] b = new byte[16384]; for (int n; (n = in.read(b)) > 0;) all.write(b, 0, n); return new JSONObject(all.toString("UTF-8"));
    } finally { k.disconnect(); }
  }
  private void done(String id, String error, boolean again) throws IOException, JSONException { ask("done", new JSONObject().put("id", id).put("error", error).put("again", again)); }
  private void keep(String id) { printed.add(id); if (printed.size() > 300) printed.remove(printed.iterator().next()); }
  /** Prints everything that waits. Gives back in how many seconds to look again. */
  int all() throws IOException, JSONException {
    for (int i = 0; i < 50; i++) {
      JSONObject p = ask("next", null).optJSONObject("print"); if (p == null) return 240; if (p.optBoolean("skip")) continue;
      String id = p.getString("id"); if (printed.contains(id)) { done(id, "", false); continue; }
      String how = p.optString("how"), target = p.optString("target"); JSONObject job = new JSONObject().put("data", p.optString("data")).put("spare", p.optString("spare")).put("port", p.optInt("port", 9100)).put("wifi".equals(how) ? "host" : "bluetooth".equals(how) ? "bluetooth" : "usb", target);
      try { Printing.print(c, job); keep(id); done(id, "", false); }
      catch (Printing.Unsent e) { done(id, e.getMessage(), true); return 8; }
      catch (Removed e) { throw e; }
      catch (IOException e) { if (printed.contains(id)) throw e; keep(id); done(id, String.valueOf(e.getMessage()), false); }
    }
    return 1;
  }
  void ring() { synchronized (bell) { next = 0; bell.notifyAll(); } }
  void stop() { going = false; Line l = line; if (l != null) l.close(); ring(); }

  /** One thread listens, one prints, so a slow printer never makes the server think this device is gone. */
  void start() {
    new Thread("marhaba-listen") { @Override public void run() {
      while (going) {
        Thread beat = null;
        try {
          final Line l = new Line(origin, "/api/print/live", token); line = l; on = true; said(true); ring();
          beat = new Thread("marhaba-beat") { @Override public void run() { try { while (going && !isInterrupted()) { l.ping(); Thread.sleep(25000); } } catch (Exception e) { l.close(); } } }; beat.start();
          while (going) if (l.hear().contains("print")) ring();
        } catch (IOException e) { /* the internet went away; tried again below */ } catch (RuntimeException e) { /* the same */ }
        if (beat != null) beat.interrupt(); Line l = line; if (l != null) l.close(); line = null; on = false; if (!going) return; said(false); Printing.nap(6000);
      }
    } }.start();
    new Thread("marhaba-print") { @Override public void run() {
      while (going) {
        int wait; synchronized (bell) { next = Long.MAX_VALUE; }
        try { wait = all(); } catch (Removed e) { gone(); return; } catch (Exception e) { wait = 15; }
        synchronized (bell) { long until = System.currentTimeMillis() + wait * 1000L; while (going && next != 0) { long left = until - System.currentTimeMillis(); if (left <= 0) break; try { bell.wait(left); } catch (InterruptedException e) { return; } } }
      }
    } }.start();
  }
  /** Somebody removed this device in Settings. */
  void gone() { stop(); }
}
