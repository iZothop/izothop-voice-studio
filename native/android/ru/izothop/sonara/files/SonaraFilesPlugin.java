package ru.izothop.sonara.files;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "SonaraFiles")
public class SonaraFilesPlugin extends Plugin {

    @PluginMethod
    public void writeDocument(PluginCall call) {
        String name = call.getString("name", "sonara-auto.zip");
        String data = call.getString("data");
        String mime = call.getString("mime", "application/zip");
        if (name == null || name.isEmpty() || data == null) {
            call.reject("Нет данных для записи");
            return;
        }
        name = name.replace("\\", "_").replace("/", "_");
        byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (Exception e) {
            call.reject("Не удалось прочитать данные");
            return;
        }
        try {
            Result saved = write(name, mime, bytes);
            JSObject ret = new JSObject();
            ret.put("uri", saved.uri);
            ret.put("path", saved.path);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Не удалось записать в Документы/SONARA: " + e.getMessage());
        }
    }

    private static final class Result {
        final String uri;
        final String path;

        Result(String uri, String path) {
            this.uri = uri;
            this.path = path;
        }
    }

    private Result write(String name, String mime, byte[] bytes) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver resolver = getContext().getContentResolver();
            Uri collection = MediaStore.Files.getContentUri("external");
            String rel = Environment.DIRECTORY_DOCUMENTS + "/SONARA";
            Uri existing = findExisting(resolver, collection, name, rel);
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
            Uri uri = existing;
            if (uri == null) {
                uri = resolver.insert(collection, values);
            }
            if (uri == null) throw new IllegalStateException("MediaStore insert failed");
            try (OutputStream out = resolver.openOutputStream(uri, "rwt")) {
                if (out == null) throw new IllegalStateException("openOutputStream failed");
                out.write(bytes);
                out.flush();
            }
            return new Result(uri.toString(), rel + "/" + name);
        }
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "SONARA");
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IllegalStateException("mkdirs failed");
        }
        File file = new File(dir, name);
        try (FileOutputStream out = new FileOutputStream(file, false)) {
            out.write(bytes);
            out.flush();
        }
        return new Result(Uri.fromFile(file).toString(), file.getAbsolutePath());
    }

    private Uri findExisting(ContentResolver resolver, Uri collection, String name, String rel) {
        String[] proj = new String[] {MediaStore.MediaColumns._ID};
        String sel = MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " + MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?";
        String[] args = new String[] {name, rel + "%"};
        try (Cursor c = resolver.query(collection, proj, sel, args, null)) {
            if (c != null && c.moveToFirst()) {
                long id = c.getLong(0);
                return ContentUris.withAppendedId(collection, id);
            }
        } catch (Exception ignored) {
            /* insert a new row */
        }
        return null;
    }
}
