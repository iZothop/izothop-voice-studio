package ru.izothop.sonara;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import ru.izothop.sonara.files.SonaraFilesPlugin;
import ru.izothop.sonara.http.SonaraHttpPlugin;
import ru.izothop.sonara.secure.SonaraSecurePlugin;
import ru.izothop.sonara.record.SonaraRecordHub;
import ru.izothop.sonara.record.SonaraRecordPlugin;
import ru.izothop.sonara.record.SonaraRecordService;
import ru.izothop.sonara.web.SonaraWebPlugin;
import ru.izothop.sonara.work.SonaraWorkPlugin;
import ru.izothop.sonara.work.SonaraWorkService;

public class MainActivity extends BridgeActivity {
    public static final String ACTION_START_RECORD = "ru.izothop.sonara.START_RECORD";
    public static final String EXTRA_START_RECORD = "sonaraStartRecord";
    private static final int REQUEST_MIC = 17;
    private boolean renderGuardInstalled = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SonaraRecordPlugin.class);
        registerPlugin(SonaraFilesPlugin.class);
        registerPlugin(SonaraSecurePlugin.class);
        registerPlugin(SonaraHttpPlugin.class);
        registerPlugin(SonaraWebPlugin.class);
        registerPlugin(SonaraWorkPlugin.class);
        super.onCreate(savedInstanceState);
        installWebViewGuards();
        requestMissingPermissions();
        handleLaunchIntent(getIntent());
    }

    @Override
    public void onStart() {
        super.onStart();
        installWebViewGuards();
    }

    private void installWebViewGuards() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        WebView web = getBridge().getWebView();
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        if (renderGuardInstalled) return;
        getBridge().addWebViewListener(
                new WebViewListener() {
                    @Override
                    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                        recoverWebView(view);
                        return true;
                    }
                });
        renderGuardInstalled = true;
    }

    private void recoverWebView(WebView view) {
        try {
            if (view != null) {
                ViewParent parent = view.getParent();
                if (parent instanceof ViewGroup) {
                    ((ViewGroup) parent).removeView(view);
                }
                view.destroy();
            }
        } catch (RuntimeException ignored) {
            /* WebView may already be gone */
        }
        runOnUiThread(this::recreate);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLaunchIntent(intent);
    }

    private void handleLaunchIntent(Intent intent) {
        if (intent == null) return;
        boolean start =
                ACTION_START_RECORD.equals(intent.getAction())
                        || intent.getBooleanExtra(EXTRA_START_RECORD, false);
        if (!start) return;
        SonaraRecordHub.pendingStartRecord = true;
        if (hasMicPermission()) {
            Intent svc = new Intent(this, SonaraRecordService.class);
            svc.setAction(SonaraRecordService.ACTION_START);
            svc.putExtra(SonaraRecordService.EXTRA_SAMPLE_RATE, 48000);
            svc.putExtra(SonaraRecordService.EXTRA_CHANNELS, 1);
            svc.putExtra(SonaraRecordService.EXTRA_CAPTURE, true);
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            } catch (Exception ignored) {
                /* JS will retry after permissions */
            }
        } else {
            requestMissingPermissions();
        }
    }

    private boolean hasMicPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void requestMissingPermissions() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        java.util.ArrayList<String> needed = new java.util.ArrayList<>();
        if (!hasMicPermission()) {
            needed.add(Manifest.permission.RECORD_AUDIO);
            needed.add(Manifest.permission.MODIFY_AUDIO_SETTINGS);
        }
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (Build.VERSION.SDK_INT <= 28
                && ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                        != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), REQUEST_MIC);
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        if (SonaraWorkService.isHolding() && getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().onResume();
                getBridge().getWebView().resumeTimers();
            } catch (RuntimeException ignored) {
            }
        }
    }
}
