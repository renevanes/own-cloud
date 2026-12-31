package nl.eigencloud.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Application;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.widget.Toast;

import java.io.IOException;

/**
 * Bijwerken terwijl de app open is, zoals de andere apps van Rene: bij openen kijken en daarna om de paar minuten ({@link UpdateRegel}).
 * Bij het openen installeert hij een nieuwe versie meteen (via wifi, als Android dat toestaat) of biedt hij hem aan met één knop. Was je al
 * bezig, dan sluit de app niet onder je handen: de versie staat klaar en gaat erop kort nadat je de app verlaat.
 * Werkt ook als er nog geen cloud is (tijdens het opzetten): de app zelf komt van ghcr.io.
 */
final class UpdateCheck implements Application.ActivityLifecycleCallbacks {
    private UpdateCheck() {}

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** Er staat een activiteit van de app op het scherm (dan mag de installatie meteen om bevestiging vragen). */
    static volatile java.lang.ref.WeakReference<Activity> visible = new java.lang.ref.WeakReference<>(null);
    private static volatile boolean busy;
    /** Hoeveel schermen van de app er in beeld zijn, ook die van de kluis, Gmail of de scanner. */
    private static volatile int schermen;
    private static long weg;
    private static boolean vers;
    private static final Runnable RONDE = UpdateCheck::ronde;

    static void start(Application app) { app.registerActivityLifecycleCallbacks(new UpdateCheck()); }

    /** Kijkt of luistert er nu iemand? Dan installeert de achtergrondtaak niets, want daarmee sluit de app. */
    static boolean inGebruik() { return schermen > 0 || Speler.bezig(); }

    @Override
    public void onActivityStarted(Activity a) {
        if (schermen++ == 0) vers |= UpdateRegel.versGeopend(weg, SystemClock.elapsedRealtime());
    }

    @Override
    public void onActivityStopped(Activity a) {
        if (--schermen > 0) return;
        weg = SystemClock.elapsedRealtime();
        if (Updater.staatKlaar(a) && Updater.vanzelf(a)) SyncJob.naSluiten(a);
    }

    static void resumed(Activity a) {
        visible = new java.lang.ref.WeakReference<>(a);
        // Terug uit "apps installeren toestaan" na een tik op Bijwerken: nu installeren.
        if (Prefs.str(a, "update.pendingInstall") != null && Updater.canInstall(a)) {
            Prefs.setStr(a, "update.pendingInstall", null);
            installNow(a, false);
            return;
        }
        if (!Prefs.flag(a, Prefs.UPDATES)) return;
        MAIN.removeCallbacks(RONDE);
        MAIN.postDelayed(RONDE, UpdateRegel.OPEN);
        boolean begin = vers;
        vers = false;
        // Op de achtergrond gevonden, maar Android wil een tik van jou: die vraag kan nu komen.
        if (begin && Prefs.str(a, "update.vraagt") != null) {
            Prefs.setStr(a, "update.vraagt", null);
            Prefs.setStr(a, "update.mislukt", null);
        }
        boolean nu = begin && Updater.vanzelf(a) && (Updater.staatKlaar(a) || Updater.magVerder(a));
        if (!nu && !UpdateRegel.tijd(System.currentTimeMillis(), Prefs.num(a, "update.checked"), UpdateRegel.OPEN)) {
            String v = Prefs.str(a, "update.version");
            if (v != null && Prefs.str(a, "update.installing") == null) klaar(a, v, true);
            return;
        }
        kijk(a, begin, true);
    }

    /** De app staat al een tijdje open: alleen kijken, en laten zien wat er klaarstaat. */
    private static void ronde() {
        Activity a = visible.get();
        if (a == null || !Prefs.flag(a, Prefs.UPDATES)) return;
        MAIN.postDelayed(RONDE, UpdateRegel.OPEN);
        kijk(a, false, false);
    }

    private static void kijk(Activity a, boolean installeren, boolean vragen) {
        if (busy) return;
        busy = true;
        new Thread(() -> {
            try {
                Updater.Release r = Updater.kort(a);
                if (r == null) return;
                if (installeren && Updater.vanzelf(a) && !Updater.evenNiet(a, r.version)) {
                    MAIN.post(() -> Toast.makeText(a, Taal.t(a, "Eigen Cloud wordt bijgewerkt naar versie " + r.version), Toast.LENGTH_LONG).show());
                    Updater.install(a, r, Updater.netwerkWeg(a));
                } else {
                    MAIN.post(() -> klaar(a, r.version, vragen));
                }
            } catch (AppDownload.NietNu e) {
                // geen fout: later verder
            } catch (IOException | RuntimeException e) {
                Prefs.setStr(a, "update.error", e.getMessage());
            } finally {
                busy = false;
            }
        }, "update-check").start();
    }

    static void paused(Activity a) {
        if (visible.get() != a) return;
        visible.clear();
        MAIN.removeCallbacks(RONDE);
    }

    /** Er staat een nieuwe versie klaar. Gaat hij er vanzelf op zodra je weg bent, of ben je bezig, dan volstaat de strook onderin je cloud. */
    private static void klaar(Activity a, String version, boolean vragen) {
        if (vragen && !Updater.vanzelf(a)) { offer(a, version); return; }
        if (visible.get() == a && a instanceof MainActivity) ((MainActivity) a).updateKlaar(version);
    }

    /** Dialoog met een knop Bijwerken (wat er nieuw is staat er bewust niet bij: dat zie je na de update in je cloud); "Later" vraagt het pas de volgende dag weer. */
    private static void offer(Activity a, String version) {
        if (a.isFinishing() || visible.get() != a) return;
        // In je cloud staat het al onderin beeld, met één knop (web/features/bijwerken.js). Dan geen tweede vraag eroverheen.
        if (a instanceof MainActivity && ((MainActivity) a).updateKlaar(version)) return;
        Weigering tegen = Updater.weigering(a);
        if (tegen != null && tegen.wacht(System.currentTimeMillis())) return; // net geprobeerd en tegengehouden: dan helpt de knop niet
        String later = Prefs.str(a, "update.later");
        if (later != null && later.startsWith(version + "@") && System.currentTimeMillis() - Long.parseLong(later.substring(version.length() + 1)) < 20 * 3_600_000L) return;
        String msg = "Er is een nieuwe versie van Eigen Cloud.";
        if (!Updater.canInstall(a)) msg += "\n\nAndroid vraagt één keer of Eigen Cloud updates mag installeren. Zet dat aan en kom terug; daarna gaat bijwerken vanzelf.";
        new AlertDialog.Builder(a, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(Taal.t(a, "Nieuwe versie: " + version))
                .setMessage(Taal.t(a, msg))
                .setPositiveButton(Taal.t(a, "Bijwerken"), (d, w) -> installNow(a, true))
                .setNegativeButton(Taal.t(a, "Later"), (d, w) -> Prefs.setStr(a, "update.later", version + "@" + System.currentTimeMillis()))
                .show();
    }

    private static void installNow(Activity a, boolean askPermission) {
        if (!Updater.canInstall(a)) {
            if (!askPermission) return;
            Prefs.setStr(a, "update.pendingInstall", "1");
            a.startActivity(Updater.installPermissionIntent(a));
            return;
        }
        Toast.makeText(a, Taal.t(a, "Nieuwe versie wordt gedownload…"), Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            try {
                Updater.Release r = Updater.check(a);
                if (r == null) { MAIN.post(() -> Toast.makeText(a, Taal.t(a, "Je hebt de nieuwste versie."), Toast.LENGTH_SHORT).show()); return; }
                Updater.install(a, r, () -> false);
            } catch (IOException | RuntimeException e) {
                Prefs.setStr(a, "update.error", e.getMessage());
                MAIN.post(() -> Toast.makeText(a, Taal.t(a, "Bijwerken lukte niet: " + e.getMessage()), Toast.LENGTH_LONG).show());
            }
        }, "update-install").start();
    }

    @Override public void onActivityCreated(Activity a, Bundle b) { /* niets */ }

    @Override public void onActivityResumed(Activity a) { /* niets */ }

    @Override public void onActivityPaused(Activity a) { /* niets */ }

    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { /* niets */ }

    @Override public void onActivityDestroyed(Activity a) { /* niets */ }
}
