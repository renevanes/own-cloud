package nl.eigencloud.app;

import android.content.Context;
import android.content.Intent;

/** Je taken op het beginscherm, met een rondje om ze af te vinken; de rest als bij {@link AgendaWidget}. */
public final class TakenWidget extends AgendaWidget {
    @Override
    public void onReceive(Context context, Intent i) {
        if (!Widgets.VINK.equals(i.getAction())) { super.onReceive(context, i); return; }
        Context c = Clouds.in(context, i.getIntExtra(Widgets.CLOUD, 0));
        if (Clouds.weg(c)) return;
        String[] taak = i.getData().getSchemeSpecificPart().split(":", 2);
        Widgets.vink(c, Long.parseLong(taak[0]), "null".equals(taak[1]) ? null : taak[1]);
        // Bewust geen goAsync: Android geeft de volgende tik (terugzetten) pas door als deze is afgehandeld. Stopt de app
        // tijdens het wachten, dan verstuurt de taak van SyncJob hem alsnog.
        SyncJob.naVink(c);
        new Thread(() -> Widgets.naVink(c), "eigen-widget").start();
    }
}
