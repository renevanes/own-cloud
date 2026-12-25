package nl.eigencloud.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;

/** De stopwatch op het beginscherm; het werk zit in {@link Stopwatch}. De knop in de melding komt ook hier binnen. */
public final class StopwatchWidget extends AppWidgetProvider {
    @Override
    public void onReceive(Context context, Intent i) {
        if (!Stopwatch.DRUK.equals(i.getAction())) { super.onReceive(context, i); return; }
        Context c = Clouds.in(context, i.getIntExtra(Stopwatch.CLOUD, 0));
        if (Clouds.weg(c)) return;
        boolean start = i.getBooleanExtra(Stopwatch.START, false);
        PendingResult klaar = goAsync();
        Thread werk = new Thread(() -> Stopwatch.druk(c, start), "eigen-stopwatch");
        werk.start();
        // Android laat een ontvanger hooguit tien seconden begaan; duurt het langer, dan gaat het verzoek gewoon door.
        new Thread(() -> {
            try { werk.join(8_000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } finally { klaar.finish(); }
        }, "eigen-stopwatch-klaar").start();
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager m, int[] ids) {
        Context c = Clouds.vast(context.getApplicationContext());
        Stopwatch.teken(c);
        new Thread(() -> {
            try {
                CloudApi api = CloudApi.fromApp(c);
                if (api != null) Stopwatch.sync(c, api);
            } catch (java.io.IOException | RuntimeException e) { /* de gewone ronde probeert het weer */ }
        }, "eigen-stopwatch").start();
    }
}
