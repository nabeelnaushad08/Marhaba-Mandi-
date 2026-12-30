package com.zenthoz.marhaba;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.*;

/** Keeps printing for the other phones while the screen is off or another app is open. Android shows a small notice while it runs. */
public class Station extends Service {
  private Work work; private String token = ""; private PowerManager.WakeLock awake; private WifiManager.WifiLock wifi;
  static SharedPreferences kept(Context c) { return c.getSharedPreferences("station", MODE_PRIVATE); }
  static void go(Context c) { if (kept(c).getString("token", "").isEmpty()) return; try { c.startForegroundService(new Intent(c, Station.class)); } catch (RuntimeException e) { /* Android allows it again when the app is opened */ } }
  static void end(Context c) { kept(c).edit().clear().commit(); c.stopService(new Intent(c, Station.class)); }
  @Override public IBinder onBind(Intent i) { return null; }
  private Notification note(boolean on) {
    NotificationManager m = getSystemService(NotificationManager.class); m.createNotificationChannel(new NotificationChannel("printing", "Printing", NotificationManager.IMPORTANCE_LOW));
    return new Notification.Builder(this, "printing").setSmallIcon(R.drawable.note).setColor(0xFF6B0F26).setOngoing(true).setContentTitle(on ? "Printing is ready" : "Waiting for the internet").setContentText(on ? "Other phones can print on this device's printers." : "This device still prints its own bills.").setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, Main.class), PendingIntent.FLAG_IMMUTABLE)).build();
  }
  @Override public int onStartCommand(Intent i, int f, int n) {
    if (Build.VERSION.SDK_INT >= 29) startForeground(1, note(false), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE); else startForeground(1, note(false));
    String t = kept(this).getString("token", ""); if (t.isEmpty()) { stopSelf(); return START_NOT_STICKY; }
    if (awake == null) {
      awake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "marhaba:printing"); awake.acquire();
      wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "marhaba:printing"); wifi.acquire();
    }
    if (work == null || !t.equals(token)) {
      if (work != null) work.stop(); token = t;
      work = new Work(getApplicationContext(), getString(R.string.origin), t) {
        @Override void said(boolean on) { if (going) getSystemService(NotificationManager.class).notify(1, note(on)); }
        @Override void gone() { stop(); if (token.equals(kept(Station.this).getString("token", ""))) end(Station.this); }
      }; work.start();
    } else { work.said(work.on); work.ring(); }
    return START_STICKY;
  }
  @Override public void onDestroy() { if (work != null) work.stop(); if (awake != null) { awake.release(); wifi.release(); } super.onDestroy(); }
}
