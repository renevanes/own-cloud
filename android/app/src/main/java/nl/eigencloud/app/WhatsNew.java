package nl.eigencloud.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;

import java.io.IOException;
import java.io.InputStream;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * "Wat is er nieuw": na een update één keer de wijzigingen sinds de versie die je eerder gebruikte. Het
 * wijzigingslog (changelog.json uit de repository) zit in de app; bij een nieuwe installatie toont hij niets.
 */
final class WhatsNew {
    private WhatsNew() {}

    private static final String SEEN = "whatsnew.code";
    private static final int VOLUIT = 5;

    /** Het wijzigingslog in de app, nieuwste eerst: [{version, date, changes[]}]. */
    static List<Object> log(Context c) {
        try (InputStream in = c.getAssets().open("www/changelog.json")) {
            List<Object> l = Json.asList(Json.parse(Bytes.utf8(Bytes.readAll(in))));
            return l != null ? l : new ArrayList<>();
        } catch (IOException | RuntimeException e) {
            return new ArrayList<>();
        }
    }

    /** De regels van één versie uit het log van de app, of een lege lijst. */
    static List<String> changesOf(List<Object> log, String version) {
        List<String> out = new ArrayList<>();
        for (Object e : log) {
            if (version != null && version.equals(Json.str(e, "version"))) {
                for (Object line : Json.listAt(e, "changes")) out.add(String.valueOf(line));
            }
        }
        return out;
    }

    /** Bij openen: na een update eenmalig tonen wat er nieuw is. */
    static void maybeShow(Activity a) {
        long seen = Prefs.num(a, SEEN);
        if (seen >= BuildConfig.VERSION_CODE) return;
        Prefs.setNum(a, SEEN, BuildConfig.VERSION_CODE);
        if (seen == 0 && freshInstall(a)) return;
        // Alle versies die je hebt overgeslagen, de nieuwste vijf voluit; bij een update vanaf een app zonder deze functie alleen de nieuwste.
        String lastSeen = Prefs.str(a, "whatsnew.version");
        List<Object> nieuw = VersieLijst.sinds(log(a), lastSeen);
        Prefs.setStr(a, "whatsnew.version", BuildConfig.VERSION_NAME);
        if (nieuw.isEmpty()) return;
        List<Object> show = nieuw.subList(0, Math.min(VOLUIT, nieuw.size()));
        dialog(a, "Nieuw in versie " + BuildConfig.VERSION_NAME, show, show.size() > 1, nieuw.size() - show.size(), true);
    }

    /** Voor het scherm Wat is er nieuw in de webapp (web/features/watnieuw.js). */
    static String voorScherm(Context c) {
        String straks = Prefs.str(c, "update.nieuws");
        Object klaar = null;
        try { if (straks != null) klaar = Json.parse(straks); } catch (RuntimeException e) { /* dan zonder */ }
        return Json.stringify(Json.obj("app", log(c), "straks", klaar));
    }

    /** Het hele wijzigingslog (knop in Instellingen → Telefoon). */
    static void showAll(Activity a) {
        dialog(a, "Wat is er nieuw", log(a), true, 0, false);
    }

    /** Het scherm in je cloud bladert en zoekt makkelijker, en zegt ook wanneer je cloud een versie kreeg. Kent je cloud dat scherm nog niet, dan de lijst van de app zelf. */
    private static void alle(Activity a) {
        if (a instanceof MainActivity) ((MainActivity) a).naarScherm("watnieuw", () -> showAll(a)); else showAll(a);
    }

    private static void dialog(Activity a, String title, List<Object> entries, boolean headers, int nogMeer, boolean moreButton) {
        StringBuilder sb = new StringBuilder();
        for (Object e : entries) {
            if (headers) sb.append(sb.length() > 0 ? "\n" : "").append(Taal.t(a, "Versie " + Json.str(e, "version"))).append(dateOf(a, e)).append('\n');
            for (Object line : Json.listAt(e, "changes")) sb.append("• ").append(line).append('\n');
        }
        if (nogMeer > 0) sb.append('\n').append(Taal.t(a, nogMeer == 1 ? "Je sloeg nog 1 versie over. Die staat bij Alle versies." : "Je sloeg nog " + nogMeer + " versies over. Die staan bij Alle versies."));
        if (sb.length() == 0) sb.append(Taal.t(a, "Geen wijzigingen bekend."));
        AlertDialog.Builder b = new AlertDialog.Builder(a, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(Taal.t(a, title))
                .setMessage(sb.toString().trim())
                .setPositiveButton(Taal.t(a, "Fijn"), null);
        if (moreButton) b.setNeutralButton(Taal.t(a, "Alle versies"), (d, w) -> alle(a));
        if (!a.isFinishing()) b.show();
    }

    private static String dateOf(Context c, Object e) {
        String d = Json.str(e, "date");
        if (d == null || !d.matches("\\d{4}-\\d{2}-\\d{2}")) return "";
        return " (" + LocalDate.parse(d).format(DateTimeFormatter.ofPattern("d MMMM yyyy", Taal.van(c).streek)) + ")";
    }

    private static boolean freshInstall(Context c) {
        try {
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return pi.firstInstallTime == pi.lastUpdateTime;
        } catch (PackageManager.NameNotFoundException e) {
            return true;
        }
    }
}
