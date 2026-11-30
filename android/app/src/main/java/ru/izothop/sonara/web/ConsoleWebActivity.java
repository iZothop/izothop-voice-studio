package ru.izothop.sonara.web;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * Plain in-app WebView fallback for devices without Custom Tabs (Huawei without GMS).
 * Shows the site only: no JS injection, no DOM access, no request or cookie interception.
 * Cookies are kept by the system CookieManager so the user stays signed in.
 *
 * The toolbar (Назад / Готово) stays above the WebView and above system bars so it
 * remains tappable on HarmonyOS / punch-hole displays.
 */
public class ConsoleWebActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_TITLE = "title";
    private static final int REQ_FILE = 41;
    private static final int REQ_MIC = 42;
    private static final int GRAPHITE = 0xFF0C0C0D;
    private static final int PAPER = 0xFFF3F1EC;
    private static final int STEEL = 0xFFC9CFD8;
    private static final int TERRACOTTA = 0xFFC45C4A;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingPermission;
    private boolean closed;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(GRAPHITE);
        getWindow().setNavigationBarColor(GRAPHITE);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(GRAPHITE);
        root.setFitsSystemWindows(false);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(GRAPHITE);
        bar.setPadding(dp(8), dp(6), dp(8), dp(6));
        bar.setElevation(24f);
        bar.setTranslationZ(24f);
        bar.setClickable(true);
        bar.setFocusable(false);
        if (Build.VERSION.SDK_INT >= 21) bar.setZ(24f);

        TextView back = barButton("Назад", STEEL, GRAPHITE);
        back.setOnClickListener(v -> goBackOrClose());
        TextView title = new TextView(this);
        title.setText(getIntent().getStringExtra(EXTRA_TITLE));
        title.setTextColor(PAPER);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        title.setTypeface(Typeface.SANS_SERIF, Typeface.BOLD);
        title.setPadding(dp(10), 0, dp(10), 0);
        title.setMaxLines(1);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        TextView done = barButton("Готово", TERRACOTTA, PAPER);
        done.setEnabled(true);
        done.setClickable(true);
        done.setFocusable(true);
        done.setOnClickListener(v -> closeConsole());
        bar.addView(back);
        bar.addView(title, tlp);
        bar.addView(done);

        ProgressBar progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setElevation(24f);

        web = new WebView(this);
        if (Build.VERSION.SDK_INT >= 21) web.setZ(0f);
        web.setBackgroundColor(GRAPHITE);

        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        FrameLayout wrap = new FrameLayout(this);
        wrap.setBackgroundColor(GRAPHITE);
        wrap.addView(root, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // Keep the bar above the WebView in z-order in case the WebView draws outside its bounds.
        bar.bringToFront();
        setContentView(wrap);

        ViewCompat.setOnApplyWindowInsetsListener(wrap, (v, insets) -> {
            Insets sys = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            root.setPadding(sys.left, sys.top, sys.right, sys.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(wrap);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); // the site itself needs JS; we inject nothing
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportMultipleWindows(false);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int p) {
                progress.setProgress(p);
                progress.setVisibility(p >= 100 ? View.GONE : View.VISIBLE);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    Intent pick = params.createIntent();
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    startActivityForResult(Intent.createChooser(pick, "Выберите файл"), REQ_FILE);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean wantsMic = false;
                for (String r : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsMic = true;
                }
                if (!wantsMic) {
                    request.deny();
                    return;
                }
                if (ContextCompat.checkSelfPermission(ConsoleWebActivity.this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    pendingPermission = request;
                    ActivityCompat.requestPermissions(
                            ConsoleWebActivity.this, new String[] {Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                goBackOrClose();
            }
        });

        String url = getIntent().getStringExtra(EXTRA_URL);
        if (url != null && url.startsWith("https://")) web.loadUrl(url);
        else closeConsole();
    }

    private TextView barButton(String label, int bg, int fg) {
        TextView b = new TextView(this);
        b.setText(label);
        b.setTextColor(fg);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(Typeface.SANS_SERIF, Typeface.BOLD);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(dp(48));
        b.setMinWidth(dp(88));
        b.setPadding(dp(16), dp(10), dp(16), dp(10));
        b.setEnabled(true);
        b.setClickable(true);
        b.setFocusable(true);
        b.setContentDescription(label);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(bg);
        shape.setCornerRadius(dp(12));
        b.setBackground(shape);
        b.setElevation(6f);
        if (Build.VERSION.SDK_INT >= 21) b.setZ(26f);
        return b;
    }

    private void goBackOrClose() {
        if (web != null && web.canGoBack()) web.goBack();
        else closeConsole();
    }

    /** Closes the console and notifies the app so it can read the clipboard Voice ID. */
    private void closeConsole() {
        if (closed) return;
        closed = true;
        setResult(RESULT_OK);
        SonaraWebPlugin.emitClosed();
        finish();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE || fileCallback == null) return;
        fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        fileCallback = null;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != REQ_MIC || pendingPermission == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            pendingPermission.grant(new String[] {PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            pendingPermission.deny();
        }
        pendingPermission = null;
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        if (isFinishing()) closeConsole();
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
