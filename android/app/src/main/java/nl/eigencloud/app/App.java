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
        Foutlogboek.start(this); // als eerste: ook een fout hieronder komt in het foutlogboek
        // Alleen in een testversie (assembleDebug): de proef op een toestel (test/toestel) kan dan de schermen bedienen.
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) android.webkit.WebView.setWebContentsDebuggingEnabled(true);
        Kastje.start(this); // eerst: hierna kan er iets naar je cloud willen
        Rand.start(this);
        Appslot.start(this);
        UpdateCheck.start(this);
        RadioWeg.ruimOp(this);
        new Thread(() -> Kopie.ruimOp(this), "eigen-kopie-weg").start();
        Kern.naam("Eigen Cloud");
        // Alleen vaste woorden van de kern, nooit gegevens: naar het Android-logboek.
        Kern.logboek((c, soort, tekst) -> Log.i(TAG, "kern " + soort + ": " + tekst));
        Kern.draden(r -> () -> {
            try { r.run(); } catch (Throwable t) { Log.w(TAG, "kern DRAAD: " + t.getClass().getSimpleName()); Foutlogboek.draad(this, t); }
        });
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_BACKGROUND) Assistent.krap();
    }
}
