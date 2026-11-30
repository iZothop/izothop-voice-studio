package ru.izothop.sonara.work;

import android.content.Intent;
import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SonaraWork")
public class SonaraWorkPlugin extends Plugin {
    private static final String TAG = "SonaraWork";

    @PluginMethod
    public void start(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Intent intent = new Intent(getContext(), SonaraWorkService.class);
            intent.setAction(SonaraWorkService.ACTION_START);
            intent.putExtra(SonaraWorkService.EXTRA_TITLE, call.getString("title", "iZothop Voice Studio"));
            intent.putExtra(SonaraWorkService.EXTRA_TEXT, call.getString("text", "Идёт обработка"));
            boolean started = startServiceSafely(intent, true);
            ret.put("started", started);
            if (!started) ret.put("error", "startForegroundService");
        } catch (Throwable t) {
            Log.e(TAG, "start failed", t);
            ret.put("started", false);
            ret.put("error", t.getClass().getSimpleName());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void update(PluginCall call) {
        try {
            if (SonaraWorkService.isHolding()) {
                Intent intent = new Intent(getContext(), SonaraWorkService.class);
                intent.setAction(SonaraWorkService.ACTION_UPDATE);
                if (call.getData().has("title")) {
                    intent.putExtra(SonaraWorkService.EXTRA_TITLE, call.getString("title"));
                }
                if (call.getData().has("text")) {
                    intent.putExtra(SonaraWorkService.EXTRA_TEXT, call.getString("text"));
                }
                startServiceSafely(intent, false);
            }
        } catch (Throwable t) {
            Log.w(TAG, "update failed: " + t.getClass().getSimpleName());
        }
        call.resolve();
    }

    @PluginMethod
    public void finish(PluginCall call) {
        try {
            if (SonaraWorkService.isHolding()) {
                Intent intent = new Intent(getContext(), SonaraWorkService.class);
                intent.setAction(SonaraWorkService.ACTION_FINISH);
                intent.putExtra(SonaraWorkService.EXTRA_DONE_TITLE, call.getString("title", "iZothop Voice Studio"));
                intent.putExtra(SonaraWorkService.EXTRA_DONE_TEXT, call.getString("text", "Готово"));
                startServiceSafely(intent, false);
            }
        } catch (Throwable t) {
            Log.w(TAG, "finish failed: " + t.getClass().getSimpleName());
        }
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        try {
            if (SonaraWorkService.isHolding()) {
                Intent intent = new Intent(getContext(), SonaraWorkService.class);
                intent.setAction(SonaraWorkService.ACTION_CANCEL);
                startServiceSafely(intent, false);
            }
        } catch (Throwable t) {
            Log.w(TAG, "cancel failed: " + t.getClass().getSimpleName());
        }
        call.resolve();
    }

    @PluginMethod
    public void isHolding(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("holding", SonaraWorkService.isHolding());
        call.resolve(ret);
    }

    /**
     * startForegroundService may throw SecurityException /
     * ForegroundServiceStartNotAllowedException on Android 14+ and some Huawei builds.
     * Never let that escape to the Capacitor bridge (the JS promise can hang).
     * finish/update use a regular startService only while the FGS is already running.
     */
    private boolean startServiceSafely(Intent intent, boolean asForeground) {
        try {
            if (asForeground && Build.VERSION.SDK_INT >= 26) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
            return true;
        } catch (Throwable t) {
            Log.e(TAG, "service start " + (asForeground ? "foreground" : "regular") + " failed", t);
            return false;
        }
    }
}
