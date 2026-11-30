package ru.izothop.sonara.http;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

@CapacitorPlugin(name = "SonaraHttp")
public class SonaraHttpPlugin extends Plugin {

    @PluginMethod
    public void request(PluginCall call) {
        String url = call.getString("url");
        String method = call.getString("method", "GET");
        if (url == null || url.isEmpty()) {
            call.reject("missing url");
            return;
        }
        Integer timeout = call.getInt("timeoutMs", 90000);
        String bodyText = call.getString("bodyText");
        String bodyBase64 = call.getString("bodyBase64");
        JSONObject headersJson = call.getObject("headers");

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL parsed = new URL(url);
                if (!"https".equalsIgnoreCase(parsed.getProtocol())) {
                    call.reject("only https is allowed");
                    return;
                }
                conn = (HttpURLConnection) parsed.openConnection();
                conn.setRequestMethod(method.toUpperCase());
                conn.setConnectTimeout(timeout);
                conn.setReadTimeout(timeout);
                conn.setInstanceFollowRedirects(true);
                if (headersJson != null) {
                    Iterator<String> keys = headersJson.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        conn.setRequestProperty(k, String.valueOf(headersJson.get(k)));
                    }
                }
                byte[] body = null;
                if (bodyBase64 != null && !bodyBase64.isEmpty()) {
                    body = Base64.decode(bodyBase64, Base64.DEFAULT);
                } else if (bodyText != null) {
                    body = bodyText.getBytes(StandardCharsets.UTF_8);
                }
                if (body != null && !"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) {
                    conn.setDoOutput(true);
                    try (OutputStream out = conn.getOutputStream()) {
                        out.write(body);
                    }
                }
                int status;
                try {
                    status = conn.getResponseCode();
                } catch (Exception e) {
                    status = conn.getResponseCode();
                }
                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                byte[] raw = readAll(stream);
                JSObject headers = new JSObject();
                Map<String, List<String>> map = conn.getHeaderFields();
                if (map != null) {
                    for (Map.Entry<String, List<String>> e : map.entrySet()) {
                        if (e.getKey() != null && e.getValue() != null && !e.getValue().isEmpty()) {
                            headers.put(e.getKey().toLowerCase(), e.getValue().get(0));
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("status", status);
                ret.put("headers", headers);
                ret.put("bodyBase64", Base64.encodeToString(raw, Base64.NO_WRAP));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("network error");
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private static byte[] readAll(InputStream in) throws Exception {
        if (in == null) return new byte[0];
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        in.close();
        return out.toByteArray();
    }
}
