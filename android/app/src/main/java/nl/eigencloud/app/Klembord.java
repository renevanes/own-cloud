package nl.eigencloud.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Een rapport over een probleem doorgeven (web/shared/probleem.js): op het klembord, of met het deelmenu van Android. */
final class Klembord {
    private Klembord() {}

    /** Een rapport is een paar bladzijden. Veel meer past niet door Android heen en hoort hier ook niet. */
    private static final int MAX = 100_000;

    private static boolean past(String tekst) { return tekst != null && !tekst.trim().isEmpty() && tekst.length() <= MAX; }

    static boolean zet(Activity a, String tekst) {
        ClipboardManager cm = a.getSystemService(ClipboardManager.class);
        if (cm == null || !past(tekst)) return false;
        try {
            cm.setPrimaryClip(ClipData.newPlainText("Eigen Cloud", tekst));
            return true;
        } catch (RuntimeException e) {
            return false; // sommige toestellen weigeren het; dan probeert de pagina het zelf
        }
    }

    static void deel(Activity a, String tekst) {
        if (!past(tekst)) return;
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, tekst);
        a.runOnUiThread(() -> {
            try { a.startActivity(Intent.createChooser(i, null)); } catch (RuntimeException ignored) { /* niets om mee te delen */ }
        });
    }

    /** "versie 1.260, Google Pixel 8, Android 16" */
    static String toestel(Context c) { return Taal.t(c, "versie " + BuildConfig.VERSION_NAME + ", " + Build.MANUFACTURER + " " + Build.MODEL + ", Android " + Build.VERSION.RELEASE); }
}
