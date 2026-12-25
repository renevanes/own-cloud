package nl.eigencloud.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;

import java.io.IOException;
import java.util.Map;

import nl.eigencloud.core.Json;

/**
 * De radiowekker gaat: de zender op het wekkervolume, van zacht naar gewoon in een minuut. Doet de zender het na twintig seconden niet, dan
 * de wekkertoon van de telefoon, en anders piepjes: hij gaat in elk geval. Stopt vanzelf na een uur. Eigen proces, zie {@link RadioWekker}.
 */
public final class WekkerService extends Service {
    static final int ID = 26;
    private static final String KANAAL = "radiowekker", STOP = "stop", STRAKS = "straks";
    private static final long GEDULD = 20_000, HOOGUIT = 60 * 60_000L;
    private static final AudioAttributes GELUID = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable luider = this::harder, naarToon = this::toon, genoeg = this::klaar, piep = this::piep;
    private MediaPlayer speler;
    private ToneGenerator pieper;
    private PowerManager.WakeLock wakker;
    private AudioFocusRequest voorrang;
    private Map<String, Object> wekker, tekst;
    private long begon;
    private int poging;
    private boolean gesprek;

    static void start(Context c, String id) { c.startForegroundService(new Intent(c, WekkerService.class).putExtra("id", id)); }

    static void stop(Context c) { c.stopService(new Intent(c, WekkerService.class)); }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        String actie = i == null ? null : i.getAction();
        if (wekker != null && (STOP.equals(actie) || STRAKS.equals(actie))) {
            if (STRAKS.equals(actie)) RadioWekker.straks(this, String.valueOf(wekker.get("id")));
            klaar();
            return START_NOT_STICKY;
        }
        Map<String, Object> alles = RadioWekker.lees(this);
        tekst = Json.map(alles, "tekst");
        Map<String, Object> w = RadioWekker.vind(alles, i == null ? null : i.getStringExtra("id"));
        if (w != null) wekker = w;
        meld(null); // altijd eerst: Android eist de melding binnen een paar tellen
        if (wekker == null) { klaar(); return START_NOT_STICKY; }
        if (w == null) return START_NOT_STICKY;
        ga();
        return START_NOT_STICKY;
    }

    private String t(String naam, String anders) { String s = Json.str(tekst, naam); return s == null ? anders : s; }

    private void meld(String uitleg) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel k = new NotificationChannel(KANAAL, t("kanaal", "Radiowekker"), NotificationManager.IMPORTANCE_HIGH);
        k.setSound(null, null); // het geluid is de zender zelf
        k.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(k);
        String zender = Json.str(wekker, "zender", "naam");
        Notification.Builder b = new Notification.Builder(this, KANAAL).setSmallIcon(R.drawable.ic_notify).setColor(0xff0c6b4e).setContentTitle(t("kanaal", "Radiowekker")).setContentText(uitleg != null ? uitleg : zender == null ? "" : zender)
                .setCategory(Notification.CATEGORY_ALARM).setVisibility(Notification.VISIBILITY_PUBLIC).setOngoing(true).setGroup(KANAAL) // eigen groep: anders vouwt Android hem samen met andere meldingen en zie je de knoppen niet
                .setContentIntent(RadioWekker.openen(this)).setDeleteIntent(knop(STOP))
                .addAction(new Notification.Action.Builder(null, t("straks", "Nog 10 minuten"), knop(STRAKS)).build())
                .addAction(new Notification.Action.Builder(null, t("stop", "Stoppen"), knop(STOP)).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        if (Build.VERSION.SDK_INT >= 29) startForeground(ID, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(ID, b.build());
    }

    private PendingIntent knop(String wat) { return PendingIntent.getService(this, 0, new Intent(this, WekkerService.class).setAction(wat), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }

    private void ga() {
        stil();
        begon = 0;
        if (wakker == null) { wakker = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "eigencloud:wekker"); wakker.setReferenceCounted(false); }
        wakker.acquire(HOOGUIT + 60_000);
        try { RadioWekker.bewaar(this, "gaat", Json.obj("tot", System.currentTimeMillis() + HOOGUIT)); } catch (IllegalStateException e) { /* alleen voor de knop in de app */ }
        AudioManager am = getSystemService(AudioManager.class);
        if (voorrang == null) voorrang = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(GELUID)
                // Een telefoongesprek: even stil. Een andere app die geluid wil maken, mag een wekker niet stilzetten.
                .setOnAudioFocusChangeListener(w -> { gesprek = w == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT; harder(); }, main).build();
        am.requestAudioFocus(voorrang);
        main.postDelayed(naarToon, GEDULD);
        main.postDelayed(genoeg, HOOGUIT);
        speel(Uri.parse(Json.str(wekker, "zender", "url")), false, this::toon);
    }

    private void speel(Uri wat, boolean herhaal, Runnable mis) {
        int mijn = ++poging;
        if (speler != null) { speler.release(); speler = null; }
        MediaPlayer p = speler = new MediaPlayer();
        p.setAudioAttributes(GELUID);
        p.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
        p.setLooping(herhaal);
        p.setOnPreparedListener(x -> { if (mijn != poging) return; main.removeCallbacks(naarToon); if (begon == 0) begon = SystemClock.elapsedRealtime(); harder(); p.start(); });
        p.setOnErrorListener((x, a, b) -> { if (mijn == poging) main.post(() -> { if (mijn == poging) mis.run(); }); return true; });
        p.setOnCompletionListener(x -> { if (mijn == poging) main.post(() -> { if (mijn == poging) mis.run(); }); }); // een zender stopt niet uit zichzelf: verbinding weg
        try { p.setDataSource(this, wat); p.prepareAsync(); }
        catch (IOException | RuntimeException e) { main.post(() -> { if (mijn == poging) mis.run(); }); }
    }

    /** De zender doet het niet: de wekkertoon van de telefoon. */
    private void toon() {
        main.removeCallbacks(naarToon);
        meld(t("toon", ""));
        speel(Settings.System.DEFAULT_ALARM_ALERT_URI, true, () -> { poging++; piep(); });
    }

    /** Ook geen wekkertoon (die kan op een geheugenkaart staan die nog dicht is): dan piepen. */
    private void piep() {
        try { if (pieper == null) pieper = new ToneGenerator(AudioManager.STREAM_ALARM, 90); if (!gesprek) pieper.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 800); }
        catch (RuntimeException e) { pieper = null; }
        main.postDelayed(piep, 2_000);
    }

    private void harder() {
        main.removeCallbacks(luider);
        if (speler == null || begon == 0) return;
        long sinds = SystemClock.elapsedRealtime() - begon;
        float v = gesprek ? 0f : WekkerTijd.volume(sinds);
        speler.setVolume(v, v);
        if (sinds < 60_000) main.postDelayed(luider, 500);
    }

    private void stil() {
        poging++;
        main.removeCallbacksAndMessages(null);
        if (speler != null) { speler.release(); speler = null; }
        if (pieper != null) { pieper.release(); pieper = null; }
    }

    private void klaar() { stil(); stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); }

    @Override
    public void onDestroy() {
        stil();
        if (voorrang != null) getSystemService(AudioManager.class).abandonAudioFocusRequest(voorrang);
        if (wakker != null) wakker.release();
        try { RadioWekker.bewaar(this, "gaat", Json.obj()); } catch (IllegalStateException e) { /* verloopt vanzelf */ }
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
