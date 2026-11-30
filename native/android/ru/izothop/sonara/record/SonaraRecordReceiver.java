package ru.izothop.sonara.record;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class SonaraRecordReceiver extends BroadcastReceiver {
    public static final String ACTION_STOP = "ru.izothop.sonara.record.STOP";
    public static final String ACTION_MARK = "ru.izothop.sonara.record.MARK";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        SonaraRecordService svc = SonaraRecordHub.service.get();
        if (ACTION_MARK.equals(action)) {
            if (svc != null) svc.addMarker();
            return;
        }
        if (!ACTION_STOP.equals(action)) return;
        if (svc != null) {
            svc.stopFromNotification();
        } else {
            Intent stop = new Intent(context, SonaraRecordService.class);
            stop.setAction(SonaraRecordService.ACTION_STOP);
            context.startService(stop);
        }
    }
}
