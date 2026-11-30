package ru.izothop.sonara.record;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

import ru.izothop.sonara.MainActivity;
import ru.izothop.sonara.R;

public class SonaraRecordService extends Service {
    public static final String ACTION_START = "ru.izothop.sonara.record.START";
    public static final String ACTION_STOP = "ru.izothop.sonara.record.STOP";
    public static final String ACTION_MARK = "ru.izothop.sonara.record.MARK";
    public static final String EXTRA_SAMPLE_RATE = "sampleRate";
    public static final String EXTRA_CHANNELS = "channels";
    public static final String EXTRA_CAPTURE = "capture";

    private static final String TAG = "SonaraRecord";
    private static final String CHANNEL_ID = "sonara_record";
    private static final int NOTIFICATION_ID = 17;
    private static final int PRE_SECONDS = 2;
    private static final int WAVEFORM_BINS = 128;

    private PowerManager.WakeLock wakeLock;
    private AudioRecord recorder;
    private AudioTrack monitor;
    private Thread loop;
    private FileOutputStream takeOut;
    private File pcmFile;

    private volatile boolean running;
    private volatile boolean capturing;
    private volatile boolean paused;
    private volatile float monitorGain;
    private volatile int sampleRate = 48000;
    private volatile int channels = 1;
    private volatile long takeFrames;
    private volatile String stopReason = "user";
    private final ArrayList<Double> markers = new ArrayList<>();

    private final Object ringLock = new Object();
    private short[] ring = new short[1];
    private int ringWrite;
    private int ringFilled;

    @Override
    public void onCreate() {
        super.onCreate();
        SonaraRecordHub.service.set(this);
        createChannel();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonara:record");
            wakeLock.setReferenceCounted(false);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopFromNotification();
            return START_NOT_STICKY;
        }
        if (intent != null && ACTION_MARK.equals(intent.getAction())) {
            addMarker();
            return START_STICKY;
        }
        int sr = intent != null ? intent.getIntExtra(EXTRA_SAMPLE_RATE, 48000) : 48000;
        int ch = intent != null ? intent.getIntExtra(EXTRA_CHANNELS, 1) : 1;
        boolean capture = intent != null && intent.getBooleanExtra(EXTRA_CAPTURE, false);
        if (!running) {
            startRecording(sr, ch);
            if (capture) setCapturing(true, 0);
        } else if (capture && !capturing) {
            setCapturing(true, 0);
        }
        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    public synchronized void startRecording(int requestedRate, int requestedChannels) {
        if (running) return;
        sampleRate = requestedRate >= 44100 ? requestedRate : 48000;
        channels = requestedChannels >= 2 ? 2 : 1;
        capturing = false;
        paused = false;
        takeFrames = 0;
        stopReason = "user";
        synchronized (markers) {
            markers.clear();
        }

        int chConfig = channels == 2 ? AudioFormat.CHANNEL_IN_STEREO : AudioFormat.CHANNEL_IN_MONO;
        int min = AudioRecord.getMinBufferSize(sampleRate, chConfig, AudioFormat.ENCODING_PCM_16BIT);
        if (min <= 0) {
            emitError("Не удалось открыть микрофон");
            stopSelf();
            return;
        }
        try {
            recorder = new AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    sampleRate,
                    chConfig,
                    AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(min, sampleRate * channels) * 2);
        } catch (SecurityException e) {
            emitError("Нет доступа к микрофону");
            stopSelf();
            return;
        }
        if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
            recorder.release();
            recorder = null;
            emitError("Микрофон не инициализирован");
            stopSelf();
            return;
        }
        sampleRate = recorder.getSampleRate();
        int ringSamples = Math.max(sampleRate * channels * PRE_SECONDS, 1024);
        synchronized (ringLock) {
            ring = new short[ringSamples];
            ringWrite = 0;
            ringFilled = 0;
        }

        if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire();
        running = true;
        startFg(false);
        recorder.startRecording();
        loop = new Thread(this::captureLoop, "sonara-audio");
        loop.setPriority(Thread.MAX_PRIORITY);
        loop.start();
    }

    public synchronized void setCapturing(boolean on, int prerollMs) {
        if (!running) return;
        if (on) {
            openTakeFile();
            writePreroll(prerollMs);
            capturing = true;
            paused = false;
        } else {
            capturing = false;
            closeTakeFile();
        }
        startFg(capturing && !paused);
    }

    public void setPaused(boolean value) {
        if (!running) return;
        paused = value;
        startFg(capturing && !paused);
    }

    public void setMonitorGain(float gain) {
        monitorGain = Math.max(0f, Math.min(1f, gain));
        if (monitorGain <= 0f) {
            releaseMonitor();
        }
    }

    public int getSampleRate() {
        return sampleRate;
    }

    public int getChannels() {
        return channels;
    }

    public long getTakeFrames() {
        return takeFrames;
    }

    public boolean isCapturing() {
        return capturing;
    }

    public boolean isRunning() {
        return running;
    }

    public File getPcmFile() {
        return pcmFile;
    }

    public boolean isPaused() {
        return paused;
    }

    public ArrayList<Double> getMarkers() {
        synchronized (markers) {
            return new ArrayList<>(markers);
        }
    }

    public synchronized void addMarker() {
        if (!running || !capturing) return;
        double t = sampleRate > 0 ? (double) takeFrames / (double) sampleRate : 0;
        synchronized (markers) {
            markers.add(t);
        }
        SonaraRecordHub.Listener listener = SonaraRecordHub.listener.get();
        if (listener != null) listener.onMarker(t);
        startFg(capturing && !paused);
    }

    public void stopFromNotification() {
        stopAndPublish("notification");
    }

    public void stopFromPlugin() {
        stopAndPublish("user");
    }

    private void stopAndPublish(String reason) {
        stopReason = reason;
        boolean wasCapturing = capturing;
        File path = pcmFile;
        int sr = sampleRate;
        int ch = channels;
        long frames = takeFrames;
        shutdownAudio();
        SonaraRecordHub.lastPcmFile = path;
        SonaraRecordHub.lastSampleRate = sr;
        SonaraRecordHub.lastChannels = ch;
        SonaraRecordHub.lastFrames = frames;
        SonaraRecordHub.lastWasCapturing = wasCapturing;
        SonaraRecordHub.lastMarkers = getMarkers();
        SonaraRecordHub.Listener listener = SonaraRecordHub.listener.get();
        if (listener != null) {
            listener.onStopped(
                    reason,
                    path != null ? path.getAbsolutePath() : "",
                    sr,
                    ch,
                    frames);
        }
        stopForeground(true);
        stopSelf();
    }

    private void shutdownAudio() {
        running = false;
        capturing = false;
        Thread t = loop;
        loop = null;
        if (t != null) {
            try {
                t.join(1000);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        if (recorder != null) {
            try {
                recorder.stop();
            } catch (Exception ignored) {
            }
            recorder.release();
            recorder = null;
        }
        releaseMonitor();
        closeTakeFile();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        SonaraRecordHub.service.compareAndSet(this, null);
    }

    @Override
    public void onDestroy() {
        if (running) {
            shutdownAudio();
        }
        SonaraRecordHub.service.compareAndSet(this, null);
        super.onDestroy();
    }

    private void captureLoop() {
        int chunk = Math.max(256, (sampleRate / 50) * channels); // ~20 ms
        short[] buf = new short[chunk];
        byte[] bytes = new byte[chunk * 2];
        ByteBuffer bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        long lastEmit = 0;
        while (running && recorder != null) {
            int n = recorder.read(buf, 0, buf.length);
            if (n <= 0) {
                if (n == AudioRecord.ERROR_DEAD_OBJECT || n == AudioRecord.ERROR_INVALID_OPERATION) {
                    emitError("Запись прервалась");
                    stopAndPublish("error");
                    return;
                }
                continue;
            }
            pushRing(buf, n);
            float peak = 0f;
            for (int i = 0; i < n; i++) {
                float a = Math.abs(buf[i]) / 32768f;
                if (a > peak) peak = a;
            }
            maybeMonitor(buf, n);
            if (capturing && !paused) {
                bb.clear();
                for (int i = 0; i < n; i++) bb.putShort(buf[i]);
                try {
                    if (takeOut != null) takeOut.write(bytes, 0, n * 2);
                    takeFrames += (n / channels);
                } catch (IOException e) {
                    emitError("Не удалось записать файл");
                    stopAndPublish("error");
                    return;
                }
            }
            long now = System.currentTimeMillis();
            if (now - lastEmit >= 50) {
                lastEmit = now;
                emitMeters(buf, n, peak);
            }
        }
    }

    private void pushRing(short[] buf, int n) {
        synchronized (ringLock) {
            short[] r = ring;
            if (r.length == 0) return;
            for (int i = 0; i < n; i++) {
                r[ringWrite] = buf[i];
                ringWrite = (ringWrite + 1) % r.length;
                if (ringFilled < r.length) ringFilled++;
            }
        }
    }

    private void writePreroll(int prerollMs) {
        int want = (int) ((Math.max(0, prerollMs) / 1000.0) * sampleRate * channels);
        short[] copy;
        int filled;
        int write;
        synchronized (ringLock) {
            filled = ringFilled;
            write = ringWrite;
            copy = ring;
        }
        int take = Math.min(want, filled);
        if (take <= 0 || takeOut == null) return;
        int start = (filled == copy.length) ? write : 0;
        start = (start + (filled - take) + copy.length) % copy.length;
        byte[] bytes = new byte[take * 2];
        ByteBuffer bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < take; i++) {
            bb.putShort(copy[(start + i) % copy.length]);
        }
        try {
            takeOut.write(bytes);
            takeFrames += (take / channels);
        } catch (IOException e) {
            emitError("Не удалось записать preroll");
        }
    }

    private void openTakeFile() {
        closeTakeFile();
        File dir = new File(getCacheDir(), "sonara-record");
        if (!dir.exists() && !dir.mkdirs()) {
            emitError("Нет папки для записи");
            return;
        }
        pcmFile = new File(dir, "take-" + System.currentTimeMillis() + ".pcm");
        try {
            takeOut = new FileOutputStream(pcmFile);
            takeFrames = 0;
            synchronized (markers) {
                markers.clear();
            }
        } catch (IOException e) {
            takeOut = null;
            emitError("Не удалось создать файл записи");
        }
    }

    private void closeTakeFile() {
        if (takeOut != null) {
            try {
                takeOut.flush();
                takeOut.close();
            } catch (IOException ignored) {
            }
            takeOut = null;
        }
    }

    private void maybeMonitor(short[] buf, int n) {
        float g = monitorGain;
        if (g <= 0.001f) return;
        ensureMonitor();
        if (monitor == null) return;
        short[] out = buf;
        if (g < 0.999f) {
            out = new short[n];
            for (int i = 0; i < n; i++) {
                int v = Math.round(buf[i] * g);
                if (v > 32767) v = 32767;
                if (v < -32768) v = -32768;
                out[i] = (short) v;
            }
        }
        monitor.write(out, 0, n);
    }

    private void ensureMonitor() {
        if (monitor != null) return;
        int chOut = channels == 2 ? AudioFormat.CHANNEL_OUT_STEREO : AudioFormat.CHANNEL_OUT_MONO;
        int min = AudioTrack.getMinBufferSize(sampleRate, chOut, AudioFormat.ENCODING_PCM_16BIT);
        if (min <= 0) return;
        try {
            monitor = new AudioTrack(
                    AudioManager.STREAM_MUSIC,
                    sampleRate,
                    chOut,
                    AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(min, sampleRate * channels / 5),
                    AudioTrack.MODE_STREAM);
            if (monitor.getState() == AudioTrack.STATE_INITIALIZED) {
                monitor.play();
            } else {
                monitor.release();
                monitor = null;
            }
        } catch (Exception e) {
            monitor = null;
        }
    }

    private void releaseMonitor() {
        if (monitor != null) {
            try {
                monitor.stop();
            } catch (Exception ignored) {
            }
            monitor.release();
            monitor = null;
        }
    }

    private void emitMeters(short[] buf, int n, float peak) {
        SonaraRecordHub.Listener listener = SonaraRecordHub.listener.get();
        if (listener == null) return;
        byte[] wave = new byte[WAVEFORM_BINS];
        int frames = n / channels;
        for (int i = 0; i < WAVEFORM_BINS; i++) {
            int idx = (int) ((i / (double) WAVEFORM_BINS) * Math.max(1, frames));
            int s = buf[Math.min(n - 1, idx * channels)];
            wave[i] = (byte) Math.max(-128, Math.min(127, s / 256));
        }
        try {
            listener.onMeters(peak, wave, takeFrames, capturing, paused);
        } catch (Exception ignored) {
        }
    }

    private void emitError(String message) {
        Log.e(TAG, message);
        SonaraRecordHub.Listener listener = SonaraRecordHub.listener.get();
        if (listener != null) {
            try {
                listener.onError(message);
            } catch (Exception ignored) {
            }
        }
    }

    private void startFg(boolean recording) {
        Notification notification = buildNotification(recording);
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private Notification buildNotification(boolean recording) {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent content = PendingIntent.getActivity(this, 0, launch, piFlags);

        Intent stop = new Intent(this, SonaraRecordReceiver.class);
        stop.setAction(SonaraRecordReceiver.ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getBroadcast(this, 1, stop, piFlags);

        Intent mark = new Intent(this, SonaraRecordReceiver.class);
        mark.setAction(SonaraRecordReceiver.ACTION_MARK);
        PendingIntent markPi = PendingIntent.getBroadcast(this, 2, mark, piFlags);

        String title = "iZothop Voice Studio";
        int markCount;
        synchronized (markers) {
            markCount = markers.size();
        }
        String text = recording
                ? (markCount > 0 ? "Идёт запись · меток " + markCount : "Идёт запись")
                : "Микрофон открыт";
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(R.drawable.ic_stat_sonara)
                .setContentIntent(content)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setPriority(NotificationCompat.PRIORITY_LOW);
        if (recording) {
            builder.addAction(0, "Метка", markPi);
        }
        return builder.addAction(0, "Стоп", stopPi).build();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Запись iZothop Voice", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Уведомление, пока идёт запись с выключенным экраном");
        channel.setSound(null, null);
        channel.setShowBadge(false);
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.createNotificationChannel(channel);
    }
}
