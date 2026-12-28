package nl.eigencloud.app;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;

/**
 * Iets gevoeligs op het klembord, en na een poosje er weer af. Android laat een app op de achtergrond niet lezen wat er op het klembord staat; daarom
 * onthouden we of er sindsdien iets nieuws op kwam. Uit de kluis: dan telt de tijd daarvan. Iets anders terwijl je de app open hebt: dan blijft het staan.
 */
final class KluisKlembord {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final String NAAM = "Kluis";
    private static Runnable straks;
    private static boolean luistert;

    private KluisKlembord() {}

    /** Alleen op de hoofddraad. seconden = 0: laten staan. */
    static void gevoelig(Context c, String tekst, int seconden) {
        ClipboardManager cm = c.getApplicationContext().getSystemService(ClipboardManager.class);
        if (cm == null) return;
        ClipData clip = ClipData.newPlainText(NAAM, tekst);
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
        clip.getDescription().setExtras(extras);
        cm.setPrimaryClip(clip);
        laatStaan();
        if (seconden <= 0) return;
        if (!luistert) { luistert = true; cm.addPrimaryClipChangedListener(() -> veranderd(cm)); }
        straks = () -> { straks = null; leeg(cm); };
        MAIN.postDelayed(straks, seconden * 1000L);
    }

    private static void laatStaan() {
        if (straks != null) MAIN.removeCallbacks(straks);
        straks = null;
    }

    private static void veranderd(ClipboardManager cm) {
        ClipDescription d = cm.getPrimaryClipDescription();
        if (d != null && !NAAM.contentEquals(d.getLabel() == null ? "" : d.getLabel())) laatStaan();
    }

    private static void leeg(ClipboardManager cm) {
        try {
            if (Build.VERSION.SDK_INT >= 28) cm.clearPrimaryClip();
            else cm.setPrimaryClip(ClipData.newPlainText("", ""));
        } catch (RuntimeException ignored) { /* sommige telefoons weigeren dit op de achtergrond */ }
    }
}
