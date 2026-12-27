package nl.eigencloud.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

import java.util.Map;
import java.util.function.Consumer;

import nl.eigencloud.core.Json;

/**
 * Houdt het voorlezen aan met het scherm uit, en zet de bediening op het vergrendelscherm, de koptelefoon en in de meldingen.
 * De webpagina (web/shared/voorlezen.js) vertelt wat er wordt voorgelezen, en krijgt terug wat iemand hier indrukt.
 */
public final class Speler extends Service {
    private static final String KANAAL = "speler";
    private static final int ID = 25;
    /** Zo lang blijft de bediening staan als je pauzeert; daarna mag Android de app weer opruimen. */
    private static final long NA_PAUZE = 10 * 60_000;

    private static volatile Map<String, Object> stand;
    private static volatile Consumer<Object> melder;
    private static volatile Speler nu;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable klaar = this::stopSelf;
    private MediaSession sessie;

    /** De koptelefoon ging eruit: dan niet verder over de luidspreker. */
    private final BroadcastReceiver los = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { doe("pauze"); }
    };

    /** Wat er nu speelt, van de webpagina; leeg = niets meer. */
    static void stand(Context c, Map<String, Object> nieuw, Consumer<Object> naarPagina) {
        melder = naarPagina;
        Speler s = nu;
        if (nieuw == null || nieuw.get("titel") == null) { stand = null; if (s != null) s.stopSelf(); return; }
        stand = nieuw;
        if (s != null) { s.toon(); return; }
        if (!Boolean.TRUE.equals(nieuw.get("speelt"))) return;
        try { c.startForegroundService(new Intent(c, Speler.class)); }
        catch (IllegalStateException e) { Foutlogboek.draad(c, e); } // niet in beeld: het geluid speelt, alleen zonder bediening
    }

    /** Er wordt voorgelezen, of net gepauzeerd. */
    static boolean bezig() { return nu != null; }

    static void stop(Context c) { stand = null; melder = null; c.stopService(new Intent(c, Speler.class)); }

    private static void doe(String wat) { stuur(Json.obj("type", "speler", "doe", wat)); }

    private static void stuur(Object detail) { Consumer<Object> m = melder; if (m != null) m.accept(detail); }

    @Override
    public void onCreate() {
        super.onCreate();
        nu = this;
        NotificationChannel k = new NotificationChannel(KANAAL, Taal.t(this, "Wat er speelt"), NotificationManager.IMPORTANCE_LOW);
        k.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(k);
        sessie = new MediaSession(this, "Eigen Cloud");
        sessie.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { doe("speel"); }
            @Override public void onPause() { doe("pauze"); }
            @Override public void onStop() { doe("stop"); }
        });
        sessie.setSessionActivity(Notify.openApp(this, null, ID));
        sessie.setActive(true);
        IntentFilter f = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(los, f, RECEIVER_NOT_EXPORTED);
        else registerReceiver(los, f);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        toon();
        String knop = i == null ? null : i.getAction();
        if (knop != null) doe(knop);
        if (stand == null) stopSelf();
        return START_NOT_STICKY;
    }

    private static String tekst(Map<String, Object> s, String naam) { Object v = s.get(naam); return v == null ? "" : v.toString(); }

    private void toon() {
        Map<String, Object> s = stand;
        boolean speelt = s != null && Boolean.TRUE.equals(s.get("speelt"));
        String titel = s == null ? "Eigen Cloud" : tekst(s, "titel"), sub = s == null ? "" : tekst(s, "sub");
        if (s != null) {
            sessie.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP)
                    .setState(speelt ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, speelt ? 1f : 0f, SystemClock.elapsedRealtime()).build());
            sessie.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, titel).putString(MediaMetadata.METADATA_KEY_ARTIST, sub).putLong(MediaMetadata.METADATA_KEY_DURATION, -1).build());
        }
        Notification.Builder b = Notify.builder(this, KANAAL).setContentTitle(titel).setContentText(sub).setContentIntent(Notify.openApp(this, null, ID))
                .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT).setShowWhen(false).setOngoing(speelt).setDeleteIntent(knop("stop"))
                .addAction(speelt ? actie(android.R.drawable.ic_media_pause, "Pauzeren", "pauze") : actie(android.R.drawable.ic_media_play, "Afspelen", "speel"))
                .setStyle(new Notification.MediaStyle().setMediaSession(sessie.getSessionToken()).setShowActionsInCompactView(0));
        if (Build.VERSION.SDK_INT >= 29) startForeground(ID, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(ID, b.build());
        main.removeCallbacks(klaar);
        if (!speelt) main.postDelayed(klaar, NA_PAUZE);
    }

    private PendingIntent knop(String wat) {
        return PendingIntent.getService(this, 0, new Intent(this, Speler.class).setAction(wat), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification.Action actie(int icoon, String naam, String wat) {
        return new Notification.Action.Builder(Icon.createWithResource(this, icoon), Taal.t(this, naam), knop(wat)).build();
    }

    /** De app is weggeveegd: dan is de webpagina weg, en het geluid dus ook. */
    @Override public void onTaskRemoved(Intent i) { stopSelf(); }

    @Override
    public void onDestroy() {
        nu = null;
        main.removeCallbacks(klaar);
        unregisterReceiver(los);
        sessie.setActive(false);
        sessie.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
