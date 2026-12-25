package nl.eigencloud.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Na herstarten of bijwerken van de app de achtergrondtaken opnieuw inplannen. */
public final class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        Notify.cancel(c, Notify.ID_UPDATE); // "wordt geïnstalleerd" blijft anders staan na het bijwerken
        // Ook zonder cloud: de achtergrondtaak kijkt dan alleen naar updates van de app.
        SyncJob.schedule(c);
        KluisWekker.plan(c);
        if (!FactuurSites.bekend(c).isEmpty()) FactuurJob.schedule(c);
        Herinneringen.plan(c); // Android vergeet wekkers bij herstarten
    }
}
