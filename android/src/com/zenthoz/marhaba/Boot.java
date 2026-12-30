package com.zenthoz.marhaba;

import android.content.*;

/** Printing for the other phones starts again after the tablet was restarted, or the app was updated. */
public class Boot extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) { String a = i.getAction(); if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) Station.go(c); }
}
