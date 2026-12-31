package com.zenthoz.marhaba;

import android.Manifest;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.usb.*;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;
import android.util.Base64;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Sends finished papers to a printer: over Wi-Fi, by USB cable or by Bluetooth. No other app or computer takes part. */
final class Printing {
  /** Nothing reached the printer, so the paper may be tried another way without printing twice. */
  static final class Unsent extends IOException { Unsent(String s) { super(s); } }
  private static final Pattern HOME = Pattern.compile("^(10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|169\\.254\\.|127\\.)[\\d.]+$");
  private static final Map<String, Object> LOCKS = new HashMap<>();
  private static Object lock(String key) { synchronized (LOCKS) { Object o = LOCKS.get(key); if (o == null) LOCKS.put(key, o = new Object()); return o; } }

  /** One paper to one printer. Papers for the same printer wait for each other. */
  static void print(Context c, JSONObject job) throws IOException, JSONException {
    byte[] data = Base64.decode(job.getString("data"), Base64.DEFAULT); String spare = job.optString("spare", "");
    if (job.has("host")) { wifi(c, job.getString("host"), job.optInt("port", 9100), data); return; }
    try {
      if (job.has("usb")) usb(c, job.getString("usb"), data);
      else if (job.has("bluetooth")) bluetooth(c, job.getString("bluetooth"), data);
      else throw new Unsent("This tablet cannot find the printer");
    } catch (Unsent e) { if (spare.isEmpty()) throw e; wifi(c, spare, 9100, data); } // USB first. Wi-Fi only when nothing went by USB.
  }

  static void wifi(Context c, String host, int port, byte[] data) throws IOException {
    if (!HOME.matcher(host).matches()) throw new IOException("The printer address must be on this Wi-Fi, such as 192.168.1.50");
    synchronized (lock("w" + host + port)) {
      Socket s = null;
      // These printers talk to one device at a time. Another phone may be printing right now, so it is tried a few times.
      long until = System.nanoTime() + 14_000_000_000L;
      while (s == null) {
        for (Network n : ways(c, host)) {
          Socket t = new Socket();
          try { if (n != null) n.bindSocket(t); t.connect(new InetSocketAddress(host, port), 2500); s = t; break; } catch (IOException e) { close(t); }
        }
        if (s == null) { if (System.nanoTime() > until) throw new Unsent("The printer at " + host + " does not answer. Is it switched on, and on the same Wi-Fi?"); nap(400); }
      }
      try {
        s.setTcpNoDelay(true); OutputStream o = s.getOutputStream(); o.write(data); o.flush(); s.shutdownOutput();
        // Closing at once can cut the end off on simple printers. Waits until the printer closes, or a moment.
        s.setSoTimeout(400); InputStream in = s.getInputStream(); byte[] b = new byte[64]; try { while (in.read(b) > 0) { } } catch (SocketTimeoutException e) { /* it stays silent, as most do */ }
      } catch (IOException e) { throw new IOException("The printer stopped in the middle. Check the paper and the lid."); } finally { close(s); }
    }
  }
  /** The ways to the printer, best first: the Wi-Fi or cable network that the address belongs to, also when it has no internet, then any other of
   * these, then whatever Android would choose by itself. Asked again for each try, because a Wi-Fi may be just coming back. */
  private static List<Network> ways(Context c, String host) {
    List<Network> near = new ArrayList<>(), far = new ArrayList<>();
    if (!host.startsWith("127.")) try {
      ConnectivityManager m = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE); InetAddress to = InetAddress.getByName(host);
      for (Network n : m.getAllNetworks()) {
        NetworkCapabilities k = m.getNetworkCapabilities(n); LinkProperties l = m.getLinkProperties(n);
        if (k == null || l == null || k.hasTransport(NetworkCapabilities.TRANSPORT_VPN) || !(k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || k.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) continue;
        boolean here = false; for (RouteInfo r : l.getRoutes()) if (!r.isDefaultRoute() && r.matches(to)) here = true;
        (here ? near : far).add(n);
      }
    } catch (IOException | RuntimeException e) { /* then Android chooses */ }
    near.addAll(far); near.add(null); return near;
  }

  private static UsbInterface face(UsbDevice d) { for (int i = 0; i < d.getInterfaceCount(); i++) if (d.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_PRINTER && out(d.getInterface(i)) != null) return d.getInterface(i); return null; }
  private static UsbEndpoint out(UsbInterface f) { for (int i = 0; i < f.getEndpointCount(); i++) { UsbEndpoint e = f.getEndpoint(i); if (e.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK && e.getDirection() == UsbConstants.USB_DIR_OUT) return e; } return null; }
  private static String usbId(UsbDevice d) { return d.getVendorId() + ":" + d.getProductId(); }
  static List<UsbDevice> plugged(Context c) { List<UsbDevice> l = new ArrayList<>(); UsbManager m = (UsbManager) c.getSystemService(Context.USB_SERVICE); if (m != null) for (UsbDevice d : m.getDeviceList().values()) if (face(d) != null) l.add(d); return l; }
  static void usb(Context c, String target, byte[] data) throws IOException {
    synchronized (lock("u" + target)) {
      UsbManager m = (UsbManager) c.getSystemService(Context.USB_SERVICE); UsbDevice d = null; for (UsbDevice x : plugged(c)) if (usbId(x).equals(target)) d = x;
      if (d == null) throw new Unsent("The USB printer is not connected. Is it switched on?");
      if (!m.hasPermission(d)) {
        m.requestPermission(d, PendingIntent.getBroadcast(c, 0, new Intent("com.zenthoz.marhaba.USB").setPackage(c.getPackageName()), PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)));
        for (int i = 0; i < 150 && !m.hasPermission(d); i++) nap(200);
        if (!m.hasPermission(d)) throw new Unsent("The USB printer is not connected yet. Press OK when Android asks to use it.");
      }
      UsbInterface f = face(d); UsbDeviceConnection k = m.openDevice(d); if (k == null) throw new Unsent("The USB printer is busy. Switch it off and on again.");
      try {
        if (!k.claimInterface(f, true)) throw new Unsent("The USB printer is busy. Switch it off and on again.");
        if (f.getAlternateSetting() != 0) k.setInterface(f);
        UsbEndpoint e = out(f);
        for (int at = 0; at < data.length;) { int n = k.bulkTransfer(e, data, at, Math.min(4096, data.length - at), 12000); if (n <= 0) throw new IOException("The printer does not take the bill. Check the paper and the lid."); at += n; }
        k.releaseInterface(f);
      } finally { k.close(); }
    }
  }

  static boolean mayBluetooth(Context c) { return Build.VERSION.SDK_INT < 31 || c.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED; }
  private static final UUID SERIAL = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
  static void bluetooth(Context c, String address, byte[] data) throws IOException {
    BluetoothAdapter a = BluetoothAdapter.getDefaultAdapter(); if (a == null || !mayBluetooth(c) || !a.isEnabled() || !BluetoothAdapter.checkBluetoothAddress(address)) throw new Unsent("The Bluetooth printer is not connected. Switch Bluetooth on.");
    synchronized (lock("b" + address)) {
      BluetoothSocket s = a.getRemoteDevice(address).createRfcommSocketToServiceRecord(SERIAL);
      try {
        try { s.connect(); } catch (IOException e) { throw new Unsent("The Bluetooth printer does not answer. Is it switched on and near?"); }
        try { OutputStream o = s.getOutputStream(); for (int at = 0; at < data.length; at += 1024) o.write(data, at, Math.min(1024, data.length - at)); o.flush(); nap(1200); } catch (IOException e) { throw new IOException("The printer stopped in the middle. Check the paper and the lid."); }
      } finally { try { s.close(); } catch (IOException e) { /* closed */ } }
    }
  }

  /** The printers this device can see by itself. */
  static JSONObject look(Context c) throws JSONException {
    JSONArray usb = new JSONArray(), blue = new JSONArray();
    for (UsbDevice d : plugged(c)) { String n = ((d.getManufacturerName() == null ? "" : d.getManufacturerName()) + " " + (d.getProductName() == null ? "" : d.getProductName())).trim(); usb.put(new JSONObject().put("path", usbId(d)).put("name", n)); }
    BluetoothAdapter a = BluetoothAdapter.getDefaultAdapter();
    // 0x600 is what Bluetooth calls imaging. Many bill printers call themselves something else, so the web page also looks at the name.
    if (a != null && mayBluetooth(c) && a.isEnabled()) for (BluetoothDevice d : a.getBondedDevices()) blue.put(new JSONObject().put("path", d.getAddress()).put("name", d.getName() == null ? "Bluetooth" : d.getName()).put("printer", d.getBluetoothClass() != null && d.getBluetoothClass().getMajorDeviceClass() == 0x600));
    return new JSONObject().put("usb", usb).put("bluetooth", blue).put("blueOff", a != null && (!mayBluetooth(c) || !a.isEnabled()));
  }
  static void nap(long ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }
  static void close(Socket s) { try { s.close(); } catch (IOException e) { /* closed */ } }
}
