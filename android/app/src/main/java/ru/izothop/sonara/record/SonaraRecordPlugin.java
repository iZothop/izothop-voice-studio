package ru.izothop.sonara.record;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.ArrayList;

import org.json.JSONArray;

@CapacitorPlugin(
        name = "SonaraRecord",
        permissions = {
            @Permission(
                    alias = "microphone",
                    strings = {Manifest.permission.RECORD_AUDIO, Manifest.permission.MODIFY_AUDIO_SETTINGS}),
            @Permission(
                    alias = "notifications",
                    strings = {Manifest.permission.POST_NOTIFICATIONS})
        })
public class SonaraRecordPlugin extends Plugin implements SonaraRecordHub.Listener {

    @Override
    public void load() {
        SonaraRecordHub.listener.set(this);
    }

    @Override
    protected void handleOnDestroy() {
        SonaraRecordHub.listener.compareAndSet(this, null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "onPerms");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "onPerms");
            return;
        }
        resolvePerms(call);
    }

    @PermissionCallback
    private void onPerms(PluginCall call) {
        resolvePerms(call);
    }

    private void resolvePerms(PluginCall call) {
        JSObject ret = new JSObject();
        PermissionState mic = getPermissionState("microphone");
        ret.put("recordAudio", mic == PermissionState.GRANTED ? "granted" : "denied");
        if (Build.VERSION.SDK_INT >= 33) {
            PermissionState n = getPermissionState("notifications");
            ret.put("notifications", n == PermissionState.GRANTED ? "granted" : "denied");
        } else {
            ret.put("notifications", "granted");
        }
        if (mic != PermissionState.GRANTED) {
            call.reject("Нужен доступ к микрофону");
            return;
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void start(PluginCall call) {
        int sampleRate = call.getInt("sampleRate", 48000);
        int channels = call.getInt("channels", 1);
        Intent intent = new Intent(getContext(), SonaraRecordService.class);
        intent.setAction(SonaraRecordService.ACTION_START);
        intent.putExtra(SonaraRecordService.EXTRA_SAMPLE_RATE, sampleRate);
        intent.putExtra(SonaraRecordService.EXTRA_CHANNELS, channels);
        if (Boolean.TRUE.equals(call.getBoolean("capturing", false))) {
            intent.putExtra(SonaraRecordService.EXTRA_CAPTURE, true);
        }
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
        } catch (Exception e) {
            call.reject("Не удалось запустить запись: " + e.getMessage());
            return;
        }
        final int sr = sampleRate;
        final int ch = channels;
        new Thread(
                        () -> {
                            SonaraRecordService svc = waitService(40, 50);
                            JSObject ret = new JSObject();
                            if (svc != null) {
                                ret.put("sampleRate", svc.getSampleRate());
                                ret.put("channels", svc.getChannels());
                            } else {
                                ret.put("sampleRate", sr);
                                ret.put("channels", ch);
                            }
                            call.resolve(ret);
                        },
                        "sonara-start")
                .start();
    }

    @PluginMethod
    public void setCapturing(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("capturing", true));
        int prerollMs = call.getInt("prerollMs", 400);
        SonaraRecordService svc = SonaraRecordHub.service.get();
        if (svc == null) {
            call.reject("Сервис записи не запущен");
            return;
        }
        svc.setCapturing(on, prerollMs);
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        SonaraRecordService svc = SonaraRecordHub.service.get();
        if (svc != null) svc.setPaused(true);
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        SonaraRecordService svc = SonaraRecordHub.service.get();
        if (svc != null) svc.setPaused(false);
        call.resolve();
    }

    @PluginMethod
    public void setMonitor(PluginCall call) {
        Double gainObj = call.getDouble("gain", 0d);
        float gain = gainObj == null ? 0f : gainObj.floatValue();
        SonaraRecordService svc = SonaraRecordHub.service.get();
        if (svc != null) svc.setMonitorGain(gain);
        call.resolve();
    }


    @PluginMethod
    public void addMarker(PluginCall call) {
        SonaraRecordService svc = SonaraRecordHub.service.get();
        if (svc != null) svc.addMarker();
        JSObject ret = new JSObject();
        ret.put("markers", markersJson(svc != null ? svc.getMarkers() : SonaraRecordHub.lastMarkers));
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        SonaraRecordService svc = SonaraRecordHub.service.get();
        JSObject ret = new JSObject();
        boolean running = svc != null && svc.isRunning();
        ret.put("running", running);
        ret.put("capturing", running && svc.isCapturing());
        ret.put("paused", running && svc.isPaused());
        ret.put("sampleRate", running ? svc.getSampleRate() : SonaraRecordHub.lastSampleRate);
        ret.put("channels", running ? svc.getChannels() : SonaraRecordHub.lastChannels);
        ret.put("frames", running ? svc.getTakeFrames() : SonaraRecordHub.lastFrames);
        ret.put("pendingStartRecord", SonaraRecordHub.pendingStartRecord);
        ret.put("markers", markersJson(running ? svc.getMarkers() : SonaraRecordHub.lastMarkers));
        call.resolve(ret);
    }

    @PluginMethod
    public void consumeLaunch(PluginCall call) {
        JSObject ret = new JSObject();
        boolean start = SonaraRecordHub.pendingStartRecord;
        SonaraRecordHub.pendingStartRecord = false;
        ret.put("startRecord", start);
        SonaraRecordService svc = SonaraRecordHub.service.get();
        boolean running = svc != null && svc.isRunning();
        ret.put("running", running);
        ret.put("capturing", running && svc.isCapturing());
        ret.put("paused", running && svc.isPaused());
        ret.put("sampleRate", running ? svc.getSampleRate() : 48000);
        ret.put("channels", running ? svc.getChannels() : 1);
        ret.put("markers", markersJson(running ? svc.getMarkers() : new ArrayList<>()));
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        SonaraRecordService svc = SonaraRecordHub.service.get();
        if (svc != null) {
            svc.stopFromPlugin();
        }
        JSObject ret = metadata();
        call.resolve(ret);
    }

    @PluginMethod
    public void readPcm(PluginCall call) {
        String path = call.getString("path");
        int channels = call.getInt("channels", SonaraRecordHub.lastChannels);
        if (channels < 1) channels = 1;
        int frameOffset = call.getInt("frameOffset", 0);
        int frames = call.getInt("frames", 0);
        File file = path != null && !path.isEmpty() ? new File(path) : SonaraRecordHub.lastPcmFile;
        if (file == null || !file.exists()) {
            call.reject("Файл записи не найден");
            return;
        }
        long byteOffset = (long) frameOffset * channels * 2L;
        int byteCount = frames * channels * 2;
        if (byteCount <= 0) {
            call.reject("Пустой фрагмент");
            return;
        }
        byte[] buf = new byte[byteCount];
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            if (byteOffset > raf.length()) {
                call.reject("Смещение за концом файла");
                return;
            }
            raf.seek(byteOffset);
            int read = raf.read(buf);
            if (read < 0) read = 0;
            if (read < byteCount) {
                byte[] slim = new byte[read];
                System.arraycopy(buf, 0, slim, 0, read);
                buf = slim;
            }
        } catch (IOException e) {
            call.reject("Не удалось прочитать запись");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("pcm", Base64.encodeToString(buf, Base64.NO_WRAP));
        ret.put("bytes", buf.length);
        call.resolve(ret);
    }

    private JSObject metadata() {
        JSObject ret = new JSObject();
        File f = SonaraRecordHub.lastPcmFile;
        ret.put("path", f != null ? f.getAbsolutePath() : "");
        ret.put("sampleRate", SonaraRecordHub.lastSampleRate);
        ret.put("channels", SonaraRecordHub.lastChannels);
        ret.put("frames", SonaraRecordHub.lastFrames);
        ret.put("wasCapturing", SonaraRecordHub.lastWasCapturing);
        ret.put("markers", markersJson(SonaraRecordHub.lastMarkers));
        return ret;
    }

    private JSONArray markersJson(ArrayList<Double> markers) {
        JSONArray arr = new JSONArray();
        if (markers == null) return arr;
        for (Double t : markers) {
            if (t != null) arr.put(t);
        }
        return arr;
    }

    private SonaraRecordService waitService(int attempts, int delayMs) {
        for (int i = 0; i < attempts; i++) {
            SonaraRecordService svc = SonaraRecordHub.service.get();
            if (svc != null && svc.isRunning()) return svc;
            try {
                Thread.sleep(delayMs);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return svc;
            }
        }
        return SonaraRecordHub.service.get();
    }

    @Override
    public void onMeters(float peak, byte[] waveform, long frames, boolean capturing, boolean paused) {
        JSObject ret = new JSObject();
        ret.put("peak", peak);
        ret.put("frames", frames);
        ret.put("capturing", capturing);
        ret.put("paused", paused);
        ret.put("waveform", Base64.encodeToString(waveform, Base64.NO_WRAP));
        notifyListeners("meters", ret);
    }

    @Override
    public void onStopped(String reason, String path, int sampleRate, int channels, long frames) {
        JSObject ret = new JSObject();
        ret.put("reason", reason);
        ret.put("path", path == null ? "" : path);
        ret.put("sampleRate", sampleRate);
        ret.put("channels", channels);
        ret.put("frames", frames);
        ret.put("wasCapturing", SonaraRecordHub.lastWasCapturing);
        ret.put("markers", markersJson(SonaraRecordHub.lastMarkers));
        notifyListeners("stopped", ret);
    }

    @Override
    public void onMarker(double time) {
        JSObject ret = new JSObject();
        ret.put("time", time);
        SonaraRecordService svc = SonaraRecordHub.service.get();
        ret.put("markers", markersJson(svc != null ? svc.getMarkers() : SonaraRecordHub.lastMarkers));
        notifyListeners("marker", ret);
    }

    @Override
    public void onError(String message) {
        JSObject ret = new JSObject();
        ret.put("message", message);
        notifyListeners("error", ret);
    }
}
