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
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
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

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;
import java.util.function.Consumer;

import nl.eigencloud.core.Json;

/**
 * Houdt podcasts en radio aan met het scherm uit, en zet de bediening op het vergrendelscherm, de koptelefoon en in de meldingen.
 * Het geluid zelf komt uit de webpagina (web/shared/speler.js): die vertelt wat er speelt, en krijgt terug wat iemand hier indrukt.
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
    private Zweef zweef;
    private Bitmap hoes;
    private String hoesVan = "";

    /** De koptelefoon ging eruit: dan niet verder over de luidspreker. */
    private final BroadcastReceiver los = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { if (!Casten.bezig()) doe("pauze"); }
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

    static void stop(Context c) { Casten.stop(); stand = null; melder = null; c.stopService(new Intent(c, Speler.class)); }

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
            @Override public void onRewind() { doe("terug"); }
            @Override public void onFastForward() { doe("vooruit"); }
            @Override public void onSkipToPrevious() { doe("terug"); }
            @Override public void onSkipToNext() { doe("vooruit"); }
            @Override public void onSeekTo(long plek) { stuur(Json.obj("type", "speler", "doe", "naar", "plek", plek)); }
        });
        sessie.setSessionActivity(Notify.openApp(this, null, ID));
        sessie.setActive(true);
        zweef = new Zweef(this, () -> { try { Notify.openApp(this, null, ID).send(); } catch (PendingIntent.CanceledException e) { /* dan niet */ } }, Speler::doe);
        Zweef.luister(() -> main.post(this::zweven));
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

    private static long getal(Map<String, Object> s, String naam) { Object v = s.get(naam); return v instanceof Number ? ((Number) v).longValue() : 0; }

    private static String tekst(Map<String, Object> s, String naam) { Object v = s.get(naam); return v == null ? "" : v.toString(); }

    private void toon() {
        Map<String, Object> s = stand;
        boolean speelt = s != null && Boolean.TRUE.equals(s.get("speelt")), live = s != null && Boolean.TRUE.equals(s.get("live"));
        String titel = s == null ? "Eigen Cloud" : tekst(s, "titel"), sub = s == null ? "" : tekst(s, "sub");
        if (s != null) {
            haalHoes(tekst(s, "beeld"));
            Object snel = s.get("snelheid");
            long mag = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP;
            if (!live) mag |= PlaybackState.ACTION_REWIND | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS;
            sessie.setPlaybackState(new PlaybackState.Builder().setActions(mag)
                    .setState(speelt ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, live ? PlaybackState.PLAYBACK_POSITION_UNKNOWN : getal(s, "plek"),
                            speelt ? snel instanceof Number ? ((Number) snel).floatValue() : 1f : 0f, SystemClock.elapsedRealtime()).build());
            MediaMetadata.Builder m = new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, titel).putString(MediaMetadata.METADATA_KEY_ARTIST, sub)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, live ? -1 : getal(s, "duur"));
            if (hoes != null) m.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, hoes);
            sessie.setMetadata(m.build());
        }
        Notification.Builder b = Notify.builder(this, KANAAL).setContentTitle(titel).setContentText(sub).setContentIntent(Notify.openApp(this, null, ID))
                .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT).setShowWhen(false).setOngoing(speelt).setDeleteIntent(knop("stop"));
        if (hoes != null) b.setLargeIcon(hoes);
        if (!live) b.addAction(actie(android.R.drawable.ic_media_rew, "Terug", "terug"));
        b.addAction(speelt ? actie(android.R.drawable.ic_media_pause, "Pauzeren", "pauze") : actie(android.R.drawable.ic_media_play, "Afspelen", "speel"));
        if (!live) b.addAction(actie(android.R.drawable.ic_media_ff, "Vooruit", "vooruit"));
        b.setStyle(new Notification.MediaStyle().setMediaSession(sessie.getSessionToken()).setShowActionsInCompactView(live ? new int[]{0} : new int[]{0, 1, 2}));
        if (Build.VERSION.SDK_INT >= 29) startForeground(ID, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(ID, b.build());
        zweven();
        main.removeCallbacks(klaar);
        if (!speelt) main.postDelayed(klaar, NA_PAUZE);
    }

    private void zweven() {
        Map<String, Object> s = stand;
        if (nu != this || s == null) zweef.weg(); else zweef.toon(Boolean.TRUE.equals(s.get("speelt")), hoes);
    }

    private PendingIntent knop(String wat) {
        return PendingIntent.getService(this, 0, new Intent(this, Speler.class).setAction(wat), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification.Action actie(int icoon, String naam, String wat) {
        return new Notification.Action.Builder(Icon.createWithResource(this, icoon), Taal.t(this, naam), knop(wat)).build();
    }

    /** Het plaatje bij de aflevering of de zender, klein genoeg voor een melding. Lukt het niet, dan zonder. */
    private void haalHoes(String url) {
        if (url.equals(hoesVan)) return;
        hoesVan = url;
        hoes = null;
        if (!url.startsWith("https://")) return;
        new Thread(() -> {
            Bitmap b = null;
            try { b = laad(url); } catch (IOException | RuntimeException e) { /* dan zonder plaatje */ }
            Bitmap klein = b;
            main.post(() -> { if (klein != null && nu == this && url.equals(hoesVan) && stand != null) { hoes = klein; toon(); } });
        }, "eigen-hoes").start();
    }

    private static Bitmap laad(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8_000);
        c.setReadTimeout(8_000);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream uit = new ByteArrayOutputStream();
            byte[] buf = new byte[16_384];
            for (int n; (n = in.read(buf)) > 0; ) { uit.write(buf, 0, n); if (uit.size() > 6_000_000) return null; }
            byte[] data = uit.toByteArray();
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, o);
            o.inJustDecodeBounds = false;
            o.inSampleSize = Math.max(1, Integer.highestOneBit(Math.max(1, Math.max(o.outWidth, o.outHeight) / 400)));
            return BitmapFactory.decodeByteArray(data, 0, data.length, o);
        } finally { c.disconnect(); }
    }

    /** De app is weggeveegd: dan is de webpagina weg, en het geluid dus ook. */
    @Override public void onTaskRemoved(Intent i) { Casten.stop(); stopSelf(); }

    @Override
    public void onDestroy() {
        nu = null;
        Zweef.luister(null);
        zweef.weg();
        main.removeCallbacks(klaar);
        unregisterReceiver(los);
        sessie.setActive(false);
        sessie.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
