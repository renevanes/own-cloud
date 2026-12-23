package nl.rene.kern;

import android.app.Activity;
import android.os.SystemClock;
import android.webkit.WebView;

/**
 * Reageert het weergaveproces van de WebView niet meer (Android 10+): een regel in het logboek (soort WEERGAVE), en
 * blijft het zo terwijl dit venster in beeld is en de focus heeft, dan na HERSTART_MS opnieuw starten (daarna bouwt
 * het venster zich opnieuw op, onRenderProcessGone: zie {@link Weergave#gestopt}). Kern, sinds 2.5.0. Een eigen klasse,
 * zodat een venster op Android 7–9 niets hoeft te laden wat daar niet bestaat: roep {@link #zet} alleen vanaf Android 10 aan.
 * De regel zegt ook in welk scherm het was (als de app dat geeft) en of de pagina op de brug wachtte ({@link #brug}):
 * dan staat de plek in de eigen code erbij; anders rekende de pagina zelf of had de telefoon het te druk.
 */
public final class WeergaveBewaking {
    private WeergaveBewaking() { }

    /** Ruim: een lange brugaanroep (exporteren) houdt de pagina ook even vast; dat is geen vastloper. */
    public static final long HERSTART_MS = 30_000;

    /** Waar de app nu is: een vaste naam van een scherm, eventueel met één vast woord erachter; "" = onbekend. */
    public interface Plek { String nu(); }

    public static void zet(WebView web, Activity a) { zet(web, a, null); }
    public static void zet(WebView web, Activity a, Plek plek) {
        try { web.setWebViewRenderProcessClient(new Klant(a, plek)); } catch (Throwable ignored) { }
    }

    /** ", scherm x" als het een gewone schermnaam is, anders niets. */
    static String scherm(String s) { return s != null && s.matches("[a-z0-9-]{1,24}( [a-z-]{1,24})?") ? ", scherm " + s : ""; }

    /** Wat de draad van de brug (JavascriptInterface) nu doet: de plek in de eigen code, of dat hij vrij is. null = onbekend. */
    static String brug(StackTraceElement[] st) {
        if (st == null) return ", brug onbekend";
        StringBuilder b = new StringBuilder();
        int n = 0;
        for (StackTraceElement e : st) {
            if (n >= 3) break;
            if (!e.getClassName().startsWith("nl.rene.")) continue;
            String k = e.getClassName();
            b.append(n++ == 0 ? " " : " < ").append(k.substring(k.lastIndexOf('.') + 1)).append('.').append(e.getMethodName()).append(':').append(e.getLineNumber());
        }
        return n == 0 ? ", brug vrij" : ", brug bezig:" + b;
    }

    private static StackTraceElement[] brugDraad() {
        try {
            Thread[] t = new Thread[Thread.activeCount() + 32];
            int n = Thread.enumerate(t);
            for (int i = 0; i < n; i++) if ("JavaBridge".equals(t[i].getName())) return t[i].getStackTrace();
        } catch (Throwable ignored) { }
        return null;
    }

    @android.annotation.TargetApi(29)
    static final class Klant extends android.webkit.WebViewRenderProcessClient {
        private final Activity a;
        private long sinds;
        private boolean gemeld;
        private final Plek plek;
        Klant(Activity a, Plek plek) { this.a = a; this.plek = plek; }
        private String waar() {
            String s = "";
            try { if (plek != null) s = plek.nu(); } catch (Throwable ignored) { }
            return scherm(s) + brug(brugDraad());
        }

        @Override public void onRenderProcessUnresponsive(WebView v, android.webkit.WebViewRenderProcess r) {
            long nu = SystemClock.elapsedRealtime();
            if (sinds == 0) sinds = nu;
            boolean inBeeld = a.hasWindowFocus();
            if (!gemeld) { gemeld = true; Kern.log(a, "WEERGAVE", "weergave reageert niet meer (vastgelopen), " + (inBeeld ? "in beeld" : "niet in beeld") + waar()); }
            if (nu - sinds >= HERSTART_MS && inBeeld && r != null && !a.isFinishing()) {
                Kern.log(a, "WEERGAVE", "weergave vastgelopen: opnieuw gestart na " + (nu - sinds) / 1000 + " s" + waar());
                sinds = 0; gemeld = false;
                try { r.terminate(); } catch (Throwable ignored) { }
            }
        }

        @Override public void onRenderProcessResponsive(WebView v, android.webkit.WebViewRenderProcess r) {
            if (gemeld) Kern.log(a, "WEERGAVE", "weergave reageert weer na " + (SystemClock.elapsedRealtime() - sinds) / 1000 + " s");
            sinds = 0; gemeld = false;
        }
    }
}
