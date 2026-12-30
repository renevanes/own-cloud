package nl.eigencloud.app;

import android.annotation.TargetApi;
import android.app.Activity;
import android.app.Application;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.window.OnBackInvokedDispatcher;

/**
 * Nieuwe Android-versies tekenen een app van rand tot rand (vanaf 15) en kennen de oude terugknop niet meer (vanaf 16). Hier staat voor alle
 * schermen tegelijk wat daarvoor nodig is: de inhoud blijft vrij van de statusbalk, de knoppen onderin, de camera en het toetsenbord, en
 * terug doet hetzelfde als altijd ({@code onBackPressed} van het scherm). Op oudere telefoons krijgen alleen de balken hun kleur.
 */
final class Rand implements Application.ActivityLifecycleCallbacks {
    static void start(Application app) { app.registerActivityLifecycleCallbacks(new Rand()); }

    @Override
    @SuppressWarnings("deprecation") // onBackPressed: elk scherm heeft er zijn eigen, en die blijft voor oudere telefoons
    public void onActivityPostCreated(Activity a, Bundle b) {
        if (Build.VERSION.SDK_INT >= 36) a.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, a::onBackPressed);
        if (Build.VERSION.SDK_INT < 35 || a instanceof SlotActivity) return; // het slot is een foto van rand tot rand (Voorkant)
        View inhoud = a.findViewById(android.R.id.content);
        inhoud.setOnApplyWindowInsetsListener((v, alles) -> {
            Insets vrij = alles.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(vrij.left, vrij.top, vrij.right, vrij.bottom);
            return WindowInsets.CONSUMED; // anders houdt de webpagina er zelf ook nog eens ruimte voor vrij
        });
        kleur(a);
    }

    /** De schermen die je thema laten zien. De andere hebben eigen kleuren, of zijn van een ander. */
    private static boolean metThema(Activity a) {
        return a instanceof MainActivity || a instanceof KluisActivity || a instanceof ConsoleActivity || a instanceof OnPhoneActivity || a instanceof GmailActivity || a instanceof SlotActivity;
    }

    /** De balken van de telefoon in de kleur van het scherm, met donkere knoppen op een lichte achtergrond en andersom. */
    @SuppressWarnings("deprecation") // setStatusBarColor: vanaf Android 15 zie je daar de achtergrond van het venster
    static void kleur(Activity a) {
        // Deze drie hebben geen eigen achtergrond: je ziet de app eronder.
        if (Build.VERSION.SDK_INT < 30 || a instanceof ShareActivity || a instanceof OpenActivity || a instanceof WidgetKeuze) return;
        Voorkant voor = a instanceof SlotActivity ? ((SlotActivity) a).voorkant : a instanceof MainActivity ? ((MainActivity) a).voorhang : null;
        String thema = metThema(a) ? Prefs.str(a, Prefs.THEMA) : null;
        boolean nacht = (a.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES; // kan intussen gewisseld zijn
        Integer eigen = ThemaRegel.achtergrond(thema, nacht), grond = voor != null ? voor.onder() : a instanceof MainActivity ? ((MainActivity) a).grond : null;
        int kleur = grond != null ? grond : eigen == null ? a.getColor(R.color.bg) : eigen;
        // Je stijl geldt in de webapp helemaal, ook de kleur van de bovenbalk. De andere schermen zitten in de app zelf en hebben daar de achtergrond.
        // En staat er een lucht boven aan je dag (web/stukken/lucht.js), dan loopt die door achter de statusbalk; een foto achter de app (web/features/achterfoto.js) ook onderaan.
        Integer lucht = voor != null ? voor.boven() : a instanceof MainActivity ? ((MainActivity) a).lucht : null, boven = lucht != null ? lucht : voor == null && a instanceof MainActivity ? ThemaRegel.boven(thema, nacht) : null;
        a.getWindow().setBackgroundDrawable(boven == null ? new ColorDrawable(kleur) : new Tweekleurig(kleur, boven, a.getWindow().getDecorView()));
        if (Build.VERSION.SDK_INT < 35) {
            a.getWindow().setStatusBarColor(boven == null ? kleur : boven);
            a.getWindow().setNavigationBarColor(kleur);
        }
        WindowInsetsController w = a.getWindow().getInsetsController();
        int onder = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS, top = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
        boolean donker = ThemaRegel.donker(thema, nacht), topLicht = lucht != null ? ThemaRegel.licht(lucht) : boven == null && !donker;
        if (w != null) w.setSystemBarsAppearance(((grond != null ? !ThemaRegel.licht(grond) : donker) ? 0 : onder) | (topLicht ? top : 0), onder | top);
    }

    /** De achtergrond van het venster met achter de statusbalk een andere kleur. */
    @TargetApi(30) // kleur() maakt hem alleen daar
    private static final class Tweekleurig extends ColorDrawable {
        private final Paint boven = new Paint();
        private final View venster;

        Tweekleurig(int kleur, int boven, View venster) { super(kleur); this.boven.setColor(boven); this.venster = venster; }

        @Override
        public void draw(Canvas doek) {
            super.draw(doek);
            WindowInsets in = venster.getRootWindowInsets();
            if (in != null) doek.drawRect(0, 0, getBounds().right, in.getInsets(WindowInsets.Type.statusBars() | WindowInsets.Type.displayCutout()).top, boven);
        }
    }

    @Override public void onActivityCreated(Activity a, Bundle b) { }
    @Override public void onActivityStarted(Activity a) { }
    @Override public void onActivityResumed(Activity a) { kleur(a); }
    @Override public void onActivityPaused(Activity a) { }
    @Override public void onActivityStopped(Activity a) { }
    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { }
    @Override public void onActivityDestroyed(Activity a) { }
}
