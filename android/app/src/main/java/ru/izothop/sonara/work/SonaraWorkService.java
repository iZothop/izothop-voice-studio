package ru.izothop.sonara.work;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.util.concurrent.atomic.AtomicBoolean;

import ru.izothop.sonara.MainActivity;
import ru.izothop.sonara.R;

public class SonaraWorkService extends Service {
    public static final String ACTION_START = "ru.izothop.sonara.work.START";
    public static final String ACTION_UPDATE = "ru.izothop.sonara.work.UPDATE";
    public static final String ACTION_FINISH = "ru.izothop.sonara.work.FINISH";
    public static final String ACTION_CANCEL = "ru.izothop.sonara.work.CANCEL";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_DONE_TITLE = "doneTitle";
    public static final String EXTRA_DONE_TEXT = "doneText";

    private static final String CHANNEL_PROGRESS = "sonara_work";
    private static final String CHANNEL_DONE = "sonara_done";
    private static final int NOTIFICATION_ID = 18;
    private static final int DONE_ID = 19;

    private static final AtomicBoolean HOLDING = new AtomicBoolean(false);

    public static boolean isHolding() {
        return HOLDING.get();
    }

    private PowerManager.WakeLock wakeLock;
    private String title = "iZothop Voice Studio";
    private String text = "Идёт обработка";
    private boolean running;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonara:work");
            wakeLock.setReferenceCounted(false);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_CANCEL.equals(action)) {
            finish(false, null, null);
            return START_NOT_STICKY;
        }
        if (ACTION_FINISH.equals(action)) {
            String doneTitle = intent.getStringExtra(EXTRA_DONE_TITLE);
            String doneText = intent.getStringExtra(EXTRA_DONE_TEXT);
            finish(true, doneTitle, doneText);
            return START_NOT_STICKY;
        }
        if (ACTION_UPDATE.equals(action) && running) {
            if (intent.hasExtra(EXTRA_TITLE)) {
                String next = intent.getStringExtra(EXTRA_TITLE);
                if (next != null && !next.isEmpty()) title = next;
            }
            if (intent.hasExtra(EXTRA_TEXT)) {
                String next = intent.getStringExtra(EXTRA_TEXT);
                if (next != null) text = next;
            }
            notifyProgress();
            return START_STICKY;
        }
        if (intent != null) {
            String nextTitle = intent.getStringExtra(EXTRA_TITLE);
            String nextText = intent.getStringExtra(EXTRA_TEXT);
            if (nextTitle != null && !nextTitle.isEmpty()) title = nextTitle;
            if (nextText != null) text = nextText;
        }
        startWork();
        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        releaseHold();
        super.onDestroy();
    }

    private void startWork() {
        HOLDING.set(true);
        if (wakeLock != null && !wakeLock.isHeld()) {
            try {
                wakeLock.acquire();
            } catch (RuntimeException ignored) {
            }
        }
        Notification notification = buildProgress();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            running = true;
        } catch (Throwable t) {
            Log.e("SonaraWork", "startForeground failed", t);
            running = false;
            releaseHold();
            try {
                stopSelf();
            } catch (Throwable ignored) {
            }
        }
    }

    private void notifyProgress() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, buildProgress());
    }

    private void finish(boolean notifyDone, String doneTitle, String doneText) {
        running = false;
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        releaseHold();
        if (notifyDone) {
            String t = doneTitle != null && !doneTitle.isEmpty() ? doneTitle : "iZothop Voice Studio";
            String body = doneText != null && !doneText.isEmpty() ? doneText : "Готово";
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(DONE_ID, buildDone(t, body));
        }
        stopSelf();
    }

    private void releaseHold() {
        HOLDING.set(false);
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (RuntimeException ignored) {
            }
        }
    }

    private PendingIntent contentIntent() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(this, 18, launch, flags);
    }

    private Notification buildProgress() {
        return new NotificationCompat.Builder(this, CHANNEL_PROGRESS)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setSmallIcon(R.drawable.ic_stat_sonara)
                .setContentIntent(contentIntent())
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .build();
    }

    private Notification buildDone(String doneTitle, String doneText) {
        return new NotificationCompat.Builder(this, CHANNEL_DONE)
                .setContentTitle(doneTitle)
                .setContentText(doneText)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(doneText))
                .setSmallIcon(R.drawable.ic_stat_sonara)
                .setContentIntent(contentIntent())
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .build();
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel progress = new NotificationChannel(
                CHANNEL_PROGRESS, "Обработка iZothop Voice Studio", NotificationManager.IMPORTANCE_LOW);
        progress.setDescription("Прогресс расшифровки и длинного синтеза при свёрнутом приложении");
        progress.setSound(null, null);
        progress.setShowBadge(false);
        nm.createNotificationChannel(progress);
        NotificationChannel done = new NotificationChannel(
                CHANNEL_DONE, "Готово iZothop Voice Studio", NotificationManager.IMPORTANCE_DEFAULT);
        done.setDescription("Уведомление, когда расшифровка или синтез закончились");
        done.setShowBadge(true);
        nm.createNotificationChannel(done);
    }
}
