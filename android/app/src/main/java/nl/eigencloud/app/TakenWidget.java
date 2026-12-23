package nl.eigencloud.app;

import android.content.Context;
import android.content.Intent;

/** Je taken op het beginscherm, met een rondje om ze af te vinken; de rest als bij {@link AgendaWidget}. */
public final class TakenWidget extends AgendaWidget {
    @Override
    public void onReceive(Context context, Intent i) {
        if (!Widgets.VINK.equals(i.getAction())) { super.onReceive(context, i); return; }
        Context c = context.getApplicationContext();
        String[] taak = i.getData().getSchemeSpecificPart().split(":", 2);
        Widgets.vink(c, Long.parseLong(taak[0]), "null".equals(taak[1]) ? null : taak[1]);
        PendingResult klaar = goAsync();
        new Thread(() -> {
            try { Widgets.naVink(c); } finally { klaar.finish(); }
        }, "eigen-widget").start();
    }
}
