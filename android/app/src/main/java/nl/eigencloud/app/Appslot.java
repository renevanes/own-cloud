package nl.eigencloud.app;

import android.app.Activity;
import android.app.Application;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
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
    /** Zolang na het openen van de camera of bestandskiezer moet de app uit beeld gaan om als uitstapje te tellen. */
    private static final long VERTREK = 5_000L;

    private static boolean open, uitstap;
    private static int inBeeld;
    private static long weg, vertrek;

    static void start(Application app) { app.registerActivityLifecycleCallbacks(new Appslot()); }

    /** Heeft deze telefoon iets om mee te ontgrendelen? */
    static boolean kan(Context c) { return c.getSystemService(KeyguardManager.class).isDeviceSecure(); }

    /** Staat het slot aan, kan het, en is er al iets om af te schermen? Tijdens het instellen van de app nog niet. */
    private static boolean actief(Context c) {
        return Prefs.flag(c, Prefs.SLOT) && kan(c)
                && (Prefs.cloudUrl(c) != null || Prefs.str(c, Prefs.DIENST_URL) != null || GmailBackend.configured(c) || ConsoleBackend.get(c).vault.exists());
    }

    static boolean dicht(Context c) { return !open && actief(c); }

    static void ontgrendeld() {
        open = true;
        weg = 0;
    }

    /** De app opent zelf de camera, de bestandskiezer of iets dergelijks: daarna niet meteen weer op slot. */
    static void uitstap() { vertrek = SystemClock.elapsedRealtime(); }

    /** Deze tonen niets uit je cloud: delen naar de cloud, een document van een andere app aannemen, en de keuze bij het neerzetten van een widget. */
    private static boolean telt(Activity a) { return !(a instanceof ShareActivity || a instanceof OpenActivity || a instanceof WidgetKeuze); }

    @Override
    public void onActivityStarted(Activity a) {
        if (!telt(a)) return;
        if (inBeeld++ == 0) {
            if (SlotRegel.dicht(weg, SystemClock.elapsedRealtime(), SlotRegel.keuze(Prefs.num(a, Prefs.SLOT_NA)), uitstap)) open = false;
            weg = 0;
            uitstap = false;
            if (!actief(a)) open = true; // zet je het slot nu aan, dan geldt het vanaf de volgende keer
        }
        beeld(a);
    }

    @Override
    public void onActivityResumed(Activity a) {
        if (!telt(a) || a instanceof SlotActivity) return;
        beeld(a);
        if (dicht(a)) a.startActivity(new Intent(a, SlotActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NO_ANIMATION));
    }

    @Override
    public void onActivityStopped(Activity a) {
        if (!telt(a) || --inBeeld > 0 || a.isChangingConfigurations()) return;
        weg = SystemClock.elapsedRealtime();
        uitstap = vertrek != 0 && weg - vertrek < VERTREK;
        vertrek = 0;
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

    @Override public void onActivityPaused(Activity a) { /* niets */ }

    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { /* niets */ }

    @Override public void onActivityDestroyed(Activity a) { /* niets */ }
}
