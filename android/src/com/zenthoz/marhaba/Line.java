package com.zenthoz.marhaba;

import android.util.Base64;
import java.io.*;
import java.net.Socket;
import java.net.URI;
import java.security.SecureRandom;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** A small WebSocket line to the restaurant's own server, which says when a paper is waiting. */
final class Line implements Closeable {
  private final Socket s; private final DataInputStream in; private final OutputStream out; private static final SecureRandom DICE = new SecureRandom();
  Line(String origin, String path, String token) throws IOException {
    URI u = URI.create(origin); boolean safe = "https".equals(u.getScheme()); int port = u.getPort() > 0 ? u.getPort() : safe ? 443 : 80;
    Socket plain = new Socket(); 
    try {
      plain.connect(new java.net.InetSocketAddress(u.getHost(), port), 10000); plain.setSoTimeout(60000);
      if (safe) {
        SSLSocket t = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(plain, u.getHost(), port, true); t.startHandshake();
        if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(u.getHost(), t.getSession())) throw new IOException("Not the restaurant's server");
        s = t;
      } else s = plain;
      in = new DataInputStream(new BufferedInputStream(s.getInputStream())); out = s.getOutputStream();
      byte[] key = new byte[16]; DICE.nextBytes(key);
      out.write(("GET " + path + " HTTP/1.1\r\nHost: " + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "") + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " + Base64.encodeToString(key, Base64.NO_WRAP) + "\r\nAuthorization: Bearer " + token + "\r\n\r\n").getBytes("US-ASCII")); out.flush();
      String first = row(); while (!row().isEmpty()) { }
      if (!first.startsWith("HTTP/1.1 101")) throw new IOException(first);
    } catch (IOException e) { Printing.close(plain); throw e; }
  }
  private String row() throws IOException { StringBuilder b = new StringBuilder(); for (int c; (c = in.readUnsignedByte()) != '\n';) { if (c != '\r') b.append((char) c); if (b.length() > 8000) throw new IOException("Too long"); } return b.toString(); }
  private synchronized void send(int kind, byte[] d) throws IOException {
    if (d.length > 125) throw new IOException("Too long");
    byte[] m = new byte[4], f = new byte[6 + d.length]; DICE.nextBytes(m); f[0] = (byte) (0x80 | kind); f[1] = (byte) (0x80 | d.length); System.arraycopy(m, 0, f, 2, 4); for (int i = 0; i < d.length; i++) f[6 + i] = (byte) (d[i] ^ m[i & 3]); out.write(f); out.flush();
  }
  void ping() throws IOException { send(1, "ping".getBytes("US-ASCII")); }
  /** Waits for the next message. Fails when the line is cut or silent for a minute. */
  String hear() throws IOException {
    ByteArrayOutputStream all = new ByteArrayOutputStream();
    while (true) {
      int a = in.readUnsignedByte(), b = in.readUnsignedByte(); long n = b & 127; if (n == 126) n = in.readUnsignedShort(); else if (n == 127) n = in.readLong();
      if (n > 1000000 || n < 0 || (b & 128) != 0) throw new IOException("Not understood"); byte[] d = new byte[(int) n]; in.readFully(d);
      int kind = a & 15; if (kind == 8) throw new IOException("Closed"); if (kind == 9) { send(10, d); continue; } if (kind == 10) continue;
      all.write(d); if ((a & 128) != 0) return all.toString("UTF-8");
    }
  }
  @Override public void close() { Printing.close(s); }
}
