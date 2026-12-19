package nl.eigencloud.app;

import android.app.Service;
import android.content.Intent;
import android.os.Binder;
import android.os.IBinder;

/** Verplicht volgens de UnifiedPush-spec: de distributor mag hiermee de app even "naar voren" halen. Doet verder niets. */
public final class PushRaiseService extends Service {
    private final IBinder binder = new Binder();
    @Override public IBinder onBind(Intent intent) { return binder; }
}
