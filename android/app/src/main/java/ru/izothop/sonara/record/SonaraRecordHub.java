package ru.izothop.sonara.record;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Process-wide bridge between the Capacitor plugin and the foreground service.
 */
public final class SonaraRecordHub {
    public interface Listener {
        void onMeters(float peak, byte[] waveform, long frames, boolean capturing, boolean paused);

        void onStopped(String reason, String path, int sampleRate, int channels, long frames);

        void onMarker(double time);

        void onError(String message);
    }

    public static final AtomicReference<SonaraRecordService> service = new AtomicReference<>();
    public static final AtomicReference<Listener> listener = new AtomicReference<>();

    public static volatile File lastPcmFile;
    public static volatile int lastSampleRate = 48000;
    public static volatile int lastChannels = 1;
    public static volatile long lastFrames = 0;
    public static volatile boolean lastWasCapturing = false;
    public static volatile ArrayList<Double> lastMarkers = new ArrayList<>();
    public static volatile boolean pendingStartRecord = false;

    public static ArrayList<Double> copyMarkers(List<Double> src) {
        return src == null ? new ArrayList<>() : new ArrayList<>(src);
    }

    private SonaraRecordHub() {}
}
