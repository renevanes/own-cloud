package nl.eigencloud.app;

import android.accounts.Account;
import android.app.Service;
import android.content.AbstractThreadedSyncAdapter;
import android.content.ContentProviderClient;
import android.content.Intent;
import android.content.SyncResult;
import android.os.Bundle;
import android.os.IBinder;

/**
 * Laat Android weten dat de app de contacten van het account "Eigen Cloud" bijhoudt (en dat je ze mag wijzigen).
 * Vraagt Android om te synchroniseren, dan start de gewone ronde van de app.
 */
public final class ContactsSyncService extends Service {
    private static final Object LOCK = new Object();
    private static Adapter adapter;

    @Override public void onCreate() { synchronized (LOCK) { if (adapter == null) adapter = new Adapter(getApplicationContext()); } }
    @Override public IBinder onBind(Intent intent) { return adapter.getSyncAdapterBinder(); }

    static final class Adapter extends AbstractThreadedSyncAdapter {
        Adapter(android.content.Context c) { super(c, true); }
        @Override public void onPerformSync(Account account, Bundle extras, String authority, ContentProviderClient provider, SyncResult result) {
            if (Prefs.flag(getContext(), Prefs.CONTACTS)) SyncJob.runNow(getContext());
        }
    }
}
