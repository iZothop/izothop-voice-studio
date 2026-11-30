package ru.izothop.sonara.secure;

import android.content.SharedPreferences;
import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKeys;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Map;

@CapacitorPlugin(name = "SonaraSecure")
public class SonaraSecurePlugin extends Plugin {
    private SharedPreferences prefs() throws Exception {
        String master = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC);
        return EncryptedSharedPreferences.create(
                "sonara_secure",
                master,
                getContext(),
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("missing key");
            return;
        }
        try {
            JSObject ret = new JSObject();
            ret.put("value", prefs().getString(key, null));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("secure storage unavailable");
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty()) {
            call.reject("missing key");
            return;
        }
        try {
            SharedPreferences.Editor ed = prefs().edit();
            if (value == null) ed.remove(key);
            else ed.putString(key, value);
            if (!ed.commit()) {
                call.reject("secure write failed");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("secure storage unavailable");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("missing key");
            return;
        }
        try {
            prefs().edit().remove(key).commit();
            call.resolve();
        } catch (Exception e) {
            call.reject("secure storage unavailable");
        }
    }

    @PluginMethod
    public void clearPrefix(PluginCall call) {
        String prefix = call.getString("prefix", "sonara.xai.");
        try {
            SharedPreferences p = prefs();
            SharedPreferences.Editor ed = p.edit();
            for (Map.Entry<String, ?> e : p.getAll().entrySet()) {
                if (e.getKey() != null && e.getKey().startsWith(prefix)) ed.remove(e.getKey());
            }
            ed.commit();
            call.resolve();
        } catch (Exception e) {
            call.reject("secure storage unavailable");
        }
    }
}
