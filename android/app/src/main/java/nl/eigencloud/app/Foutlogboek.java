package nl.eigencloud.app;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.ApplicationExitInfo;
import android.app.Notification;
import android.content.Context;
import android.os.Build;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;
import nl.rene.kern.Logboek;

/**
 * Foutlogboek: loopt de app vast, dan staat hier wanneer en waar in de code. Blijft op de telefoon (fouten.log) en gaat
 * met {@link SyncJob} naar je eigen cloud (src/fouten.ts), nergens anders heen. Persoonlijke gegevens gaan er al vóór
 * het bewaren uit ({@link FoutTekst}). Soorten: CRASH (vastgelopen), HANGT (reageerde niet), DRAAD (fout in werk op de
 * achtergrond, de app liep door) en SCHERM (fout in een scherm van je cloud).
 */
final class Foutlogboek {
    private Foutlogboek() {}

    private static final int MAX = 120_000, PER_KEER = 50, MAX_SCHERM = 20;
    /** Merkteken van de laatst verstuurde melding, en tot wanneer Androids eigen lijst van gestopte processen is bekeken. */
    private static final String TOT = "fouten.tot", GEZIEN = "fouten.gezien";
    private static int schermFouten;

    private static File file(Context c) { return new File(c.getFilesDir(), "fouten.log"); }

    /** Bij het starten van de app, vóór al het andere: elke fout die de app stopt komt eerst in het logboek. */
    static void start(Context c) {
        Thread.UncaughtExceptionHandler android = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try { schrijf(c, System.currentTimeMillis(), "CRASH", FoutTekst.fout(t.getName(), e)); } catch (Throwable ignored) { /* Android moet de app altijd nog kunnen stoppen */ }
            if (android != null) android.uncaughtException(t, e);
        });
        if (Build.VERSION.SDK_INT >= 30) new Thread(() -> {
            try { gestopt(c); } catch (IOException | RuntimeException e) { Log.w(App.TAG, "foutlogboek: " + e.getClass().getSimpleName()); }
        }, "eigen-foutlogboek").start();
    }

    /** Een fout in achtergrondwerk die de app niet stopte. */
    static void draad(Context c, Throwable t) {
        try { schrijf(c, System.currentTimeMillis(), "DRAAD", FoutTekst.fout(Thread.currentThread().getName(), t)); } catch (Throwable ignored) { /* het werk zelf gaat voor */ }
    }

    /** Een fout in een scherm van je cloud (web/app.js). Begrensd: een scherm dat blijft fout gaan vult het logboek niet. */
    static synchronized void scherm(Context c, String tekst) {
        if (tekst == null || tekst.trim().isEmpty() || schermFouten++ >= MAX_SCHERM) return;
        try { schrijf(c, System.currentTimeMillis(), "SCHERM", tekst); } catch (IOException e) { Log.w(App.TAG, "foutlogboek: niet bewaard"); }
    }

    /** Wat de app zelf niet kan zien: Android stopte hem omdat hij niet reageerde, of door een fout buiten Java. */
    @android.annotation.TargetApi(30)
    private static void gestopt(Context c) throws IOException {
        long tot = Prefs.num(c, GEZIEN), nu = System.currentTimeMillis();
        Prefs.setNum(c, GEZIEN, nu);
        if (tot == 0) return; // eerste keer: niet terugkijken naar vóór het foutlogboek
        ActivityManager am = c.getSystemService(ActivityManager.class);
        for (ApplicationExitInfo i : am.getHistoricalProcessExitReasons(null, 0, 10)) {
            boolean hangt = i.getReason() == ApplicationExitInfo.REASON_ANR;
            if (i.getTimestamp() <= tot || !(hangt || i.getReason() == ApplicationExitInfo.REASON_CRASH_NATIVE)) continue;
            String plek = "";
            if (hangt) try (InputStream in = i.getTraceInputStream()) { if (in != null) plek = FoutTekst.hoofddraad(Bytes.utf8(Bytes.readAll(in))); }
            schrijf(c, i.getTimestamp(), hangt ? "HANGT" : "CRASH", (hangt ? "App reageerde niet" : "App gestopt door een fout buiten Java")
                    + (i.getDescription() == null ? "" : ": " + i.getDescription()) + "\n" + plek);
        }
    }

    private static synchronized void schrijf(Context c, long at, String soort, String tekst) throws IOException {
        byte[] melding = Bytes.utf8(FoutTekst.melding(at, soort, BuildConfig.VERSION_NAME, tekst));
        File f = file(c);
        if (f.length() > MAX) {
            byte[] kort = Bytes.utf8(FoutTekst.inkorten(lees(c), MAX / 2));
            try (FileOutputStream out = new FileOutputStream(f)) { out.write(kort); }
        }
        try (FileOutputStream out = new FileOutputStream(f, true)) { out.write(melding); }
    }

    private static synchronized String lees(Context c) throws IOException {
        File f = file(c);
        if (!f.exists()) return "";
        try (InputStream in = new FileInputStream(f)) { return Bytes.utf8(Bytes.readAll(in)); }
    }

    /** Alles van deze telefoon af (app helemaal opnieuw instellen). */
    static synchronized void wis(Context c) {
        if (!file(c).delete() && file(c).exists()) Log.w(App.TAG, "foutlogboek: niet gewist");
    }

    /** Hoeveel meldingen nog niet in je cloud staan. */
    static int wachtend(Context c) {
        try { return Logboek.meldingen(Logboek.nieuw(lees(c), Prefs.str(c, TOT))[0]).size(); } catch (IOException | RuntimeException e) { return 0; }
    }

    /**
     * Stuurt wat nieuw is naar je eigen cloud. Lukt dat niet (geen verbinding, of je cloud heeft nog geen foutlogboek),
     * dan blijft het staan voor de volgende keer; je cloud herkent een melding die dubbel komt. Met meer clouds gaat het alleen naar de eerste.
     */
    static void stuur(Context c, CloudApi api) {
        if (!Prefs.flag(c, Prefs.ERRORS)) return;
        try {
            String[] nieuw = Logboek.nieuw(lees(c), Prefs.str(c, TOT));
            List<FoutTekst.Melding> alle = FoutTekst.leesAlles(nieuw[0]);
            if (alle.isEmpty()) return;
            int vast = 0;
            for (int i = 0; i < alle.size(); i += PER_KEER) {
                List<Object> deel = new ArrayList<>();
                for (FoutTekst.Melding m : alle.subList(i, Math.min(alle.size(), i + PER_KEER))) {
                    deel.add(Json.obj("soort", m.soort, "at", m.at, "versie", m.versie, "tekst", m.tekst));
                    if ("CRASH".equals(m.soort) || "HANGT".equals(m.soort)) vast++;
                }
                api.sendJson("POST", "/api/fouten", Json.obj("toestel", Build.MANUFACTURER + " " + Build.MODEL, "android", Build.VERSION.RELEASE, "fouten", deel));
            }
            Prefs.setStr(c, TOT, nieuw[1]);
            if (vast > 0) meld(c, vast);
        } catch (IOException | RuntimeException e) {
            Log.i(App.TAG, "foutlogboek: later opnieuw");
        }
    }

    private static void meld(Context c, int aantal) {
        if (!Prefs.flag(c, Prefs.NOTIFY) || !Prefs.flag(c, Prefs.NOTIFY_HEALTH)) return;
        Notification n = Notify.builder(c, Notify.STATUS)
                .setContentTitle(Taal.t(c, aantal == 1 ? "De app liep vast" : "De app liep " + aantal + " keer vast"))
                .setContentText(Taal.t(c, "Wat er misging staat in je foutlogboek"))
                .setContentIntent(Notify.openApp(c, "#instellingen/fouten", 5))
                .setAutoCancel(true)
                .build();
        Notify.show(c, Notify.ID_ERRORS, n);
    }

    /** De laatste meldingen, nieuwste bovenaan. */
    static String laatste(Context c, int aantal) {
        String log;
        try { log = lees(c); } catch (IOException e) { log = ""; }
        List<String> m = Logboek.meldingen(log);
        StringBuilder b = new StringBuilder();
        for (int i = m.size() - 1; i >= 0 && i >= m.size() - aantal; i--) b.append(m.get(i)).append("\n\n");
        return b.toString().trim();
    }

    /** Het logboek van deze telefoon bekijken en kopiëren, ook zonder cloud (Over Eigen Cloud). */
    static void toon(Activity a) {
        String tekst = laatste(a, 10), kop = Taal.t(a, "Probleem in Eigen Cloud") + "\nApp: " + Klembord.toestel(a) + "\n\n";
        AlertDialog.Builder d = new AlertDialog.Builder(a, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(Taal.t(a, "Foutlogboek"))
                .setMessage(tekst.isEmpty() ? Taal.t(a, "Er ging nog niets mis op deze telefoon.") : tekst)
                .setPositiveButton(Taal.t(a, "Sluiten"), null);
        if (!tekst.isEmpty()) d.setNeutralButton(Taal.t(a, "Kopiëren"), (x, w) -> Klembord.zet(a, kop + tekst));
        if (!a.isFinishing()) d.show();
    }
}
