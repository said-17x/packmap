package io.github.said17x.packmap;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/** Shows a notification while packmap is sharing, which also lets it go on with the screen off. */
public final class KeepAlive extends Service {
    static final String LOCATION = "location", RADIO = "radio";

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent == null) { stopSelf(); return START_NOT_STICKY; }
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("sharing", "Sharing with your team", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, Main.class), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getActivity(this, 1, new Intent(this, Main.class).setAction(Main.STOP), PendingIntent.FLAG_IMMUTABLE);
        Notification notice = new Notification.Builder(this, "sharing").setSmallIcon(R.drawable.notice).setContentTitle("Sharing with your team")
            .setContentText("packmap goes on with the screen off.").setContentIntent(open).setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "Stop", stop).build()).build();
        int types = 0;
        if (Build.VERSION.SDK_INT >= 29 && intent.getBooleanExtra(LOCATION, false)) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
        if (Build.VERSION.SDK_INT >= 29 && intent.getBooleanExtra(RADIO, false)) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, notice, types); else startForeground(1, notice);
        } catch (RuntimeException refused) { // Android does not allow it right now, so sharing only goes on while packmap is open
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
