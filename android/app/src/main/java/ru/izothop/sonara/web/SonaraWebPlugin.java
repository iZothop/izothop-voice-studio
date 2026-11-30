package ru.izothop.sonara.web;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

/**
 * Opens a site for the user to use directly. Never reads page content, cookies or requests.
 */
@CapacitorPlugin(name = "SonaraWeb")
public class SonaraWebPlugin extends Plugin {
    static final String ACTION_CUSTOM_TABS = "android.support.customtabs.action.CustomTabsService";
    private static SonaraWebPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    /** Fired when the in-app console activity closes (Готово, Назад, or system back). */
    public static void emitClosed() {
        SonaraWebPlugin plugin = instance;
        if (plugin == null) return;
        plugin.notifyListeners("closed", new JSObject());
    }

    @PluginMethod
    public void customTabsAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        String pkg = customTabsPackage();
        ret.put("available", pkg != null);
        ret.put("package", pkg == null ? "" : pkg);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInApp(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Нужна https-ссылка");
            return;
        }
        Intent intent = new Intent(getContext(), ConsoleWebActivity.class);
        intent.putExtra(ConsoleWebActivity.EXTRA_URL, url);
        intent.putExtra(ConsoleWebActivity.EXTRA_TITLE, call.getString("title", "xAI"));
        getActivity().startActivity(intent);
        call.resolve();
    }

    private String customTabsPackage() {
        PackageManager pm = getContext().getPackageManager();
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"));
        List<ResolveInfo> browsers;
        if (Build.VERSION.SDK_INT >= 33) {
            browsers = pm.queryIntentActivities(view, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL));
        } else {
            browsers = pm.queryIntentActivities(view, PackageManager.MATCH_ALL);
        }
        for (ResolveInfo info : browsers) {
            Intent svc = new Intent(ACTION_CUSTOM_TABS);
            svc.setPackage(info.activityInfo.packageName);
            if (pm.resolveService(svc, 0) != null) return info.activityInfo.packageName;
        }
        return null;
    }
}
