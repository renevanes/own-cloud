package nl.eigencloud.app;

import android.app.Activity;
import android.app.Application;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowManager;

/**
 * Het slot op de app: open je hem, dan vraagt hij eerst om je vingerafdruk, gezicht of de schermvergrendeling van je telefoon
 * ({@link SlotActivity}). Geldt voor elk scherm en elke weg naar binnen (pictogram, melding, widget, link), want het hangt aan
 * de levensloop van de schermen en niet aan één scherm. Je blijft gewoon ingelogd bij je cloud en alles op de achtergrond gaat door.
 *
 * Het slot gebruikt bewust geen eigen sleutel: een nieuwe vingerafdruk of andere pincode sluit je nooit buiten. Heeft de telefoon geen
 * schermvergrendeling, dan is er niets om mee te ontgrendelen en doet het slot niets. Alleen op de UI-thread.
 */
final class Appslot implements Application.ActivityLifecycleCallbacks {
    private static final SlotRegel REGEL = new SlotRegel();

    static void start(Application app) { app.registerActivityLifecycleCallbacks(new Appslot()); }

    /** Heeft deze telefoon iets om mee te ontgrendelen? */
    static boolean kan(Context c) { return c.getSystemService(KeyguardManager.class).isDeviceSecure(); }

    /** Staat het slot aan, kan het, en is er al iets om af te schermen? Tijdens het instellen van de app nog niet. */
    private static boolean actief(Context c) {
        return Prefs.flag(c, Prefs.SLOT) && kan(c)
                && (Prefs.cloudUrl(c) != null || Prefs.str(c, Prefs.DIENST_URL) != null || GmailBackend.configured(c) || ConsoleBackend.get(c).vault.exists());
    }

    static boolean dicht(Context c) { return !REGEL.open() && actief(c); }

    static void ontgrendeld() { REGEL.ontgrendeld(); }

    /** De app opent zelf de camera, de bestandskiezer of iets dergelijks: daarna niet meteen weer op slot. */
    static void uitstap() { REGEL.uitstap(nu()); }

    /** De app opent zelf een eigen scherm, of een venster van Android dat over dit scherm heen ligt: dat is geen weggaan. */
    static void eroverheen() { REGEL.eroverheen(nu()); }

    /** Iemand verlaat dit scherm ({@link Scherm}). Android zegt dit meteen; dat het scherm echt uit beeld is soms pas veel later. */
    static void verlaat() { REGEL.verlaat(nu()); }

    /** Zeker weg, ook als Android het nog niet meldt. */
    static void weg() { REGEL.weg(nu()); }

    /** Een vraag van Android over het scherm heen (een toestemming) is beantwoord. */
    static void beantwoord() { REGEL.beantwoord(); }

    private static long nu() { return SystemClock.elapsedRealtime(); }

    /** Deze tonen niets uit je cloud: delen naar de cloud, een document van een andere app aannemen, en de keuze bij het neerzetten van een widget. */
    private static boolean telt(Activity a) { return !(a instanceof ShareActivity || a instanceof OpenActivity || a instanceof WidgetKeuze); }

    @Override
    public void onActivityStarted(Activity a) {
        if (!telt(a)) return;
        REGEL.gestart(a);
        terug(a);
        beeld(a);
    }

    @Override
    public void onActivityResumed(Activity a) {
        if (!telt(a)) return;
        REGEL.vooraan(s -> ((Activity) s).isFinishing());
        terug(a); // ook hier: wie snel genoeg terug is, was voor Android nooit uit beeld
        if (a instanceof SlotActivity) return;
        beeld(a);
        if (dicht(a)) a.startActivity(new Intent(a, SlotActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NO_ANIMATION));
    }

    private static void terug(Context c) {
        REGEL.terug(nu(), SlotRegel.keuze(Prefs.num(c, Prefs.SLOT_NA)));
        if (!actief(c)) REGEL.ontgrendeld(); // zet je het slot nu aan, dan geldt het vanaf de volgende keer
    }

    /** Scherm van de telefoon uit: ook weg, al zet je hem meteen weer aan. */
    @Override
    public void onActivityPaused(Activity a) {
        if (telt(a) && !a.getSystemService(PowerManager.class).isInteractive()) weg();
    }

    @Override
    public void onActivityStopped(Activity a) {
        if (telt(a)) REGEL.gestopt(a, a.isChangingConfigurations(), nu());
    }

    /** Op slot: niets laten zien tot het slot erover staat, en geen voorbeeld in "recente apps". */
    private static void beeld(Activity a) {
        if (a instanceof SlotActivity) return;
        View inhoud = a.findViewById(android.R.id.content);
        if (inhoud != null) inhoud.setVisibility(dicht(a) ? View.INVISIBLE : View.VISIBLE);
        voorbeeld(a);
    }

    /**
     * Vóór Android 13 kan het voorbeeld alleen weg samen met schermafbeeldingen. Beheer en de kluis
     * schermen zich altijd zelf af; daar halen we dat dus nooit weg.
     */
    static void voorbeeld(Activity a) {
        boolean slot = actief(a);
        if (Build.VERSION.SDK_INT >= 33) a.setRecentsScreenshotEnabled(!slot);
        else if (slot) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else if (a instanceof MainActivity) a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    @Override public void onActivityCreated(Activity a, Bundle b) { /* niets */ }

    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { /* niets */ }

    @Override public void onActivityDestroyed(Activity a) { /* niets */ }
}
