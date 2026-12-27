package nl.eigencloud.app;

import android.app.Activity;
import android.app.Application;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.window.OnBackInvokedDispatcher;

/**
 * Nieuwe Android-versies tekenen een app van rand tot rand (vanaf 15) en kennen de oude terugknop niet meer (vanaf 16). Hier staat voor alle
 * schermen tegelijk wat daarvoor nodig is: de inhoud blijft vrij van de statusbalk, de knoppen onderin, de camera en het toetsenbord, en
 * terug doet hetzelfde als altijd ({@code onBackPressed} van het scherm). Op oudere telefoons doet dit niets.
 */
final class Rand implements Application.ActivityLifecycleCallbacks {
    static void start(Application app) { if (Build.VERSION.SDK_INT >= 35) app.registerActivityLifecycleCallbacks(new Rand()); }

    @Override
    @SuppressWarnings("deprecation") // onBackPressed: elk scherm heeft er zijn eigen, en die blijft voor oudere telefoons
    public void onActivityPostCreated(Activity a, Bundle b) {
        if (Build.VERSION.SDK_INT >= 36) a.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, a::onBackPressed);
        if (Build.VERSION.SDK_INT < 35) return;
        View inhoud = a.findViewById(android.R.id.content);
        inhoud.setOnApplyWindowInsetsListener((v, alles) -> {
            Insets vrij = alles.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(vrij.left, vrij.top, vrij.right, vrij.bottom);
            return WindowInsets.CONSUMED; // anders houdt de webpagina er zelf ook nog eens ruimte voor vrij
        });
        knoppen(a);
    }

    /** Donkere knoppen op een lichte achtergrond en andersom; de kleur van de balk zelf is die van het scherm. */
    private static void knoppen(Activity a) {
        // Deze drie hebben geen eigen achtergrond: je ziet de app eronder.
        if (Build.VERSION.SDK_INT < 35 || a instanceof ShareActivity || a instanceof OpenActivity || a instanceof WidgetKeuze) return;
        a.getWindow().setBackgroundDrawableResource(R.color.bg); // de telefoon kan intussen naar donker of licht zijn gegaan
        WindowInsetsController w = a.getWindow().getInsetsController();
        boolean donker = (a.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int licht = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS | WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
        if (w != null) w.setSystemBarsAppearance(donker ? 0 : licht, licht);
    }

    @Override public void onActivityCreated(Activity a, Bundle b) { }
    @Override public void onActivityStarted(Activity a) { }
    @Override public void onActivityResumed(Activity a) { knoppen(a); }
    @Override public void onActivityPaused(Activity a) { }
    @Override public void onActivityStopped(Activity a) { }
    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { }
    @Override public void onActivityDestroyed(Activity a) { }
}
