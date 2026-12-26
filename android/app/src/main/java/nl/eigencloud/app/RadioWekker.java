package nl.eigencloud.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import nl.eigencloud.core.Json;

/**
 * De radiowekker. De wekkers staan op deze telefoon, in opslag die Android ook na een herstart al kan lezen voordat je hem ontgrendelt:
 * werkt de telefoon zichzelf 's nachts bij, dan gaat de wekker toch. Daarom draait dit in een eigen proces (zie {@link App}), en staan de
 * vertaalde teksten bij de wekkers. De webpagina (web/uitbreidingen/radio.js) maakt en wijzigt ze via {@link #zet}.
 */
public final class RadioWekker extends BroadcastReceiver {
    static final String PLAN = "nl.eigencloud.app.WEKKER_PLAN", GAAT = "nl.eigencloud.app.WEKKER_GAAT";
    static final int MAX = 10;
    private static final long MIN = 60_000L;

    @Override
    public void onReceive(Context c, Intent i) {
        if (GAAT.equals(i.getAction())) {
            Map<String, Object> w = vind(lees(c), i.getStringExtra("id"));
            boolean straks = i.getBooleanExtra("straks", false);
            if (straks) bewaar(c, "straks", Json.obj());
            else if (w != null && getal(w, "dagen") == 0) uit(c, w);
            plan(c);
            if (w == null) return;
            try { WekkerService.start(c, String.valueOf(w.get("id"))); }
            catch (IllegalStateException e) { android.util.Log.w(App.TAG, "wekker: " + e.getClass().getSimpleName()); }
            return;
        }
        plan(c); // herstart, nieuwe versie van de app, andere tijd of tijdzone, of een wijziging in de app
    }

    // ───────── Opslag ─────────

    /**
     * Geen AtomicFile: de app en de wekker zijn twee processen, en een lezer daarvan ruimt het halve bestand op dat de ander net aan het
     * schrijven is. Dan ging een wijziging verloren. Hier schrijft ieder zijn eigen tijdelijke bestand en zet het in één keer op zijn plek.
     */
    private static File bestand(Context c, String naam) { return new File(c.createDeviceProtectedStorageContext().getFilesDir(), "wekker-" + naam + ".json"); }

    private static Map<String, Object> open(Context c, String naam) {
        try {
            Map<String, Object> m = Json.asMap(Json.parse(new String(Files.readAllBytes(bestand(c, naam).toPath()), StandardCharsets.UTF_8)));
            return m == null ? Json.obj() : m;
        } catch (IOException | RuntimeException e) { return Json.obj(); }
    }

    static void bewaar(Context c, String naam, Map<String, Object> inhoud) {
        File f = bestand(c, naam), nieuw = null;
        try {
            nieuw = File.createTempFile("wekker-", ".tmp", f.getParentFile());
            try (FileOutputStream uit = new FileOutputStream(nieuw)) { uit.write(Json.stringify(inhoud).getBytes(StandardCharsets.UTF_8)); uit.getFD().sync(); }
            Files.move(nieuw.toPath(), f.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) { if (nieuw != null) nieuw.delete(); throw new IllegalStateException(e); }
    }

    static Map<String, Object> lees(Context c) { return open(c, "lijst"); }

    static Map<String, Object> vind(Map<String, Object> alles, String id) {
        for (Object o : Json.listAt(alles, "lijst")) { Map<String, Object> w = Json.asMap(o); if (w != null && String.valueOf(w.get("id")).equals(id)) return w; }
        return null;
    }

    static int getal(Map<String, Object> w, String naam) { Object v = w.get(naam); return v instanceof Number ? ((Number) v).intValue() : 0; }

    private static String tekst(Object v, int max) { String s = v == null ? "" : v.toString(); return s.length() > max ? s.substring(0, max) : s; }

    /** Eén keer gegaan is klaar: ook andere wekkers voor één keer op precies die tijd. */
    private static void uit(Context c, Map<String, Object> nu) {
        Map<String, Object> alles = lees(c);
        for (Object o : Json.listAt(alles, "lijst")) {
            Map<String, Object> w = Json.asMap(o);
            if (getal(w, "dagen") == 0 && getal(w, "uur") == getal(nu, "uur") && getal(w, "minuut") == getal(nu, "minuut")) w.put("aan", false);
        }
        bewaar(c, "lijst", alles);
    }

    // ───────── Inplannen ─────────

    private static PendingIntent afgaan(Context c, String id, boolean straks) {
        return PendingIntent.getBroadcast(c, straks ? 2 : 1, new Intent(c, RadioWekker.class).setAction(GAAT).putExtra("id", id).putExtra("straks", straks), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean precies(Context c) { return Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager.class).canScheduleExactAlarms(); }

    private static void zetWekker(Context c, long op, PendingIntent p) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        am.cancel(p);
        if (op == Long.MAX_VALUE) return;
        // setAlarmClock: Android laat hem altijd op tijd gaan, en toont het wekkertje bovenin.
        if (precies(c)) am.setAlarmClock(new AlarmManager.AlarmClockInfo(op, openen(c)), p);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, op, p);
    }

    /** De eerstvolgende wekker klaarzetten; geeft het tijdstip, of Long.MAX_VALUE. */
    static long plan(Context c) {
        long nu = System.currentTimeMillis(), eerst = Long.MAX_VALUE;
        String id = "";
        for (Object o : Json.listAt(lees(c), "lijst")) {
            Map<String, Object> w = Json.asMap(o);
            if (!Boolean.TRUE.equals(w.get("aan"))) continue;
            long t = WekkerTijd.volgende(nu, TimeZone.getDefault(), getal(w, "uur"), getal(w, "minuut"), getal(w, "dagen"));
            if (t < eerst) { eerst = t; id = String.valueOf(w.get("id")); }
        }
        zetWekker(c, eerst, afgaan(c, id, false));
        Map<String, Object> s = open(c, "straks");
        Object op = s.get("op");
        long straks = op instanceof Number && ((Number) op).longValue() > nu ? ((Number) op).longValue() : Long.MAX_VALUE;
        zetWekker(c, straks, afgaan(c, String.valueOf(s.get("id")), true));
        return Math.min(eerst, straks);
    }

    static void straks(Context c, String id) {
        bewaar(c, "straks", Json.obj("id", id, "op", System.currentTimeMillis() + 10 * MIN));
        plan(c);
    }

    /** Het scherm met de wekkers. Niet via {@link Notify}: die kijkt bij welke cloud iets hoort, en dat is dicht zolang de telefoon op slot is. */
    static PendingIntent openen(Context c) {
        return PendingIntent.getActivity(c, WekkerService.ID, new Intent(c, MainActivity.class).putExtra(MainActivity.EXTRA_HASH, "#deel/radio/wekker").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void wis(Context c) {
        try { bewaar(c, "lijst", Json.obj()); bewaar(c, "straks", Json.obj()); plan(c); } catch (IllegalStateException e) { Foutlogboek.draad(c, e); }
    }

    // ───────── Voor de webpagina ─────────

    /** @param doe leeg = alleen kijken, "stop", "proef:<id>", of {"lijst":[…]} */
    static String zet(Context c, String doe) {
        if ("stop".equals(doe)) { WekkerService.stop(c); bewaar(c, "straks", Json.obj()); bewaar(c, "gaat", Json.obj()); plan(c); }
        else if (doe.startsWith("proef:")) { if (vind(lees(c), doe.substring(6)) != null) WekkerService.start(c, doe.substring(6)); }
        else if (doe.startsWith("{")) {
            List<Object> lijst = new ArrayList<>();
            for (Object o : Json.listAt(Json.parse(doe), "lijst")) {
                Map<String, Object> w = Json.asMap(o);
                String url = Json.str(w, "zender", "url");
                if (w == null || url == null || !url.matches("https?://\\S{3,2000}") || lijst.size() >= MAX) continue;
                lijst.add(Json.obj("id", tekst(w.get("id"), 40), "aan", Boolean.TRUE.equals(w.get("aan")), "uur", Math.floorMod(getal(w, "uur"), 24), "minuut", Math.floorMod(getal(w, "minuut"), 60),
                        "dagen", getal(w, "dagen") & 127, "zender", Json.obj("naam", tekst(Json.str(w, "zender", "naam"), 120), "url", url)));
            }
            bewaar(c, "lijst", Json.obj("lijst", lijst, "tekst", Json.obj("kanaal", Taal.t(c, "Radiowekker"), "stop", Taal.t(c, "Stoppen"), "straks", Taal.t(c, "Nog 10 minuten"), "toon", Taal.t(c, "De zender doet het niet. Daarom hoor je de wekkertoon."))));
        }
        long op = plan(c);
        Object tot = open(c, "gaat").get("tot");
        return Json.stringify(Json.obj("lijst", Json.listAt(lees(c), "lijst"), "volgende", op == Long.MAX_VALUE ? null : op, "meldingen", Notify.allowed(c), "precies", precies(c),
                "gaat", tot instanceof Number && ((Number) tot).longValue() > System.currentTimeMillis()));
    }
}
