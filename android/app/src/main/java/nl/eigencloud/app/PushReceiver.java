package nl.eigencloud.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Berichten van de UnifiedPush-distributor. Alles wat niet bij ons eigen token hoort, negeren we: een andere app kan deze
 * ontvanger ook aanroepen, maar kan zo hooguit laten kijken of er iets te melden is.
 */
public final class PushReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String token = intent.getStringExtra("token");
        Context c = Push.van(context.getApplicationContext(), token);
        if (c == null || intent.getAction() == null) return;
        switch (intent.getAction()) {
            case "org.unifiedpush.android.connector.NEW_ENDPOINT": {
                String endpoint = intent.getStringExtra("endpoint");
                if (endpoint == null || endpoint.length() > 1000) return;
                PendingResult done = goAsync();
                new Thread(() -> { try { Push.onEndpoint(c, endpoint); } finally { done.finish(); } }).start();
                return;
            }
            case "org.unifiedpush.android.connector.MESSAGE": {
                String id = intent.getStringExtra("id");
                String d = Push.distributor(c);
                if (id != null && d != null) c.sendBroadcast(new Intent(Push.MESSAGE_ACK).setPackage(d).putExtra("token", token).putExtra("id", id));
                SyncJob.runPush(c);
                return;
            }
            case "org.unifiedpush.android.connector.REGISTRATION_FAILED":
                Push.onFailed(c, intent.getStringExtra("reason"));
                return;
            case "org.unifiedpush.android.connector.UNREGISTERED":
                Push.onFailed(c, "UNREGISTERED");
                return;
            default:
        }
    }
}
