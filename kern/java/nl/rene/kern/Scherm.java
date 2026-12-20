package nl.rene.kern;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.WindowManager;

/**
 * Kleine dingen die elke app met een WebView nodig heeft: het scherm aan houden, de kleur van de systeembalken,
 * tekst delen met een andere app en kort trillen. Alles op de hoofddraad van de Activity; waarden uit de interface
 * worden begrensd.
 */
public final class Scherm {
    private Scherm() { }

    /** Hooguit zo lang trillen (ms) en zoveel tekens delen. */
    public static final int MAX_TRIL = 400, MAX_DELEN = 100_000;

    // ---------- zuiver ----------

    /** Is deze kleur licht (dan donkere pictogrammen op de balk)? */
    public static boolean licht(int kleur) {
        return 0.299 * ((kleur >> 16) & 0xFF) + 0.587 * ((kleur >> 8) & 0xFF) + 0.114 * (kleur & 0xFF) > 170;
    }
    /** Een kleur als #rrggbb of #aarrggbb; null als het iets anders is. */
    public static Integer kleur(String hex) {
        if (hex == null || !hex.matches("#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})")) return null;
        long v = Long.parseLong(hex.substring(1), 16);
        return hex.length() == 7 ? (int) (0xFF000000L | v) : (int) v;
    }
    public static int trilMs(int ms) { return Math.max(1, Math.min(ms, MAX_TRIL)); }

    // ---------- op het scherm ----------

    public static void aanHouden(Activity a, boolean aan) {
        a.runOnUiThread(() -> {
            try {
                if (aan) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } catch (Throwable ignored) { }
        });
    }

    /** De achtergrond en de systeembalken in één kleur (tot Android 15; daarna tekent de app zelf onder de balken). */
    @SuppressWarnings("deprecation")
    public static void balkKleur(Activity a, String hex) {
        Integer k = kleur(hex);
        if (k == null) return;
        final int c = k;
        a.runOnUiThread(() -> {
            try {
                a.getWindow().getDecorView().setBackgroundColor(c);
                if (Build.VERSION.SDK_INT < 35) { a.getWindow().setStatusBarColor(c); a.getWindow().setNavigationBarColor(c); }
                if (Build.VERSION.SDK_INT >= 30 && a.getWindow().getInsetsController() != null) {
                    int f = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    a.getWindow().getInsetsController().setSystemBarsAppearance(licht(c) ? f : 0, f);
                }
            } catch (Throwable ignored) { }
        });
    }

    /** Tekst delen met een app die Rene kiest (de kiezer van Android). */
    public static void deelTekst(Activity a, String onderwerp, String tekst, String kiezerTitel) {
        if (tekst == null) return;
        String t = tekst.length() > MAX_DELEN ? tekst.substring(0, MAX_DELEN) : tekst;
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, t);
        if (onderwerp != null && !onderwerp.isEmpty()) i.putExtra(Intent.EXTRA_SUBJECT, onderwerp);
        a.runOnUiThread(() -> { try { a.startActivity(Intent.createChooser(i, kiezerTitel)); } catch (Throwable ignored) { } });
    }

    @SuppressWarnings("deprecation")
    public static void tril(Context c, int ms) {
        try {
            Vibrator v = (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(trilMs(ms), VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(trilMs(ms));
        } catch (Throwable ignored) { }
    }
}
