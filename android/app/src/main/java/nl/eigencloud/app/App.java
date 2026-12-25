package nl.eigencloud.app;

import android.app.Application;
import android.util.Log;

import nl.rene.kern.Kern;

/**
 * Start van de app: vult het contract van de kern (het basisframework uit René Tools, map kern/) in, vóór al het
 * andere (kern/OVERSTAPPEN.md stap 3). Nu alleen het logboek en veilige draden, en het eigen {@link Foutlogboek}; bijwerken loopt nog via de eigen
 * {@link Updater} (ghcr.io), dus Updater.app() van de kern wordt bewust niet gezet: zonder werkt de kern-updater niet.
 */
public final class App extends Application {
    static final String TAG = "EigenCloud";

    @Override
    public void onCreate() {
        super.onCreate();
        // De radiowekker draait in een eigen proces, soms al voordat de telefoon ontgrendeld is. De gewone opslag is dan nog dicht: hier niets starten.
        if (wekkerProces()) return;
        Foutlogboek.start(this); // als eerste: ook een fout hieronder komt in het foutlogboek
        // Alleen in een testversie (assembleDebug): de proef op een toestel (test/toestel) kan dan de schermen bedienen.
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) android.webkit.WebView.setWebContentsDebuggingEnabled(true);
        Appslot.start(this);
        Zweef.start(this);
        Kern.naam("Eigen Cloud");
        // Alleen vaste woorden van de kern, nooit gegevens: naar het Android-logboek.
        Kern.logboek((c, soort, tekst) -> Log.i(TAG, "kern " + soort + ": " + tekst));
        Kern.draden(r -> () -> {
            try { r.run(); } catch (Throwable t) { Log.w(TAG, "kern DRAAD: " + t.getClass().getSimpleName()); Foutlogboek.draad(this, t); }
        });
    }

    private static boolean wekkerProces() {
        if (android.os.Build.VERSION.SDK_INT >= 28) return getProcessName().endsWith(":wekker");
        try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.FileReader("/proc/self/cmdline"))) { String s = r.readLine(); return s != null && s.trim().endsWith(":wekker"); }
        catch (java.io.IOException e) { return false; }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_BACKGROUND) Assistent.krap();
    }
}
