package nl.eigencloud.app;

import android.content.Context;
import android.content.pm.PackageManager;
import android.provider.CalendarContract;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import nl.eigencloud.app.AgendaRegels.Reeks;
import nl.eigencloud.core.Json;

/**
 * Haalt de agenda's op die al op de telefoon staan (Google, Samsung, Outlook …) en zet ze in je cloud, zonder dat je bij die dienst hoeft in te
 * loggen. Eén kant op: aan de agenda's op de telefoon verandert hier niets. De andere kant, je cloud in de agenda-app, is {@link CalendarSync}.
 *
 * Welke agenda's meedoen kies je op het scherm en bewaart de cloud, zodat je het ook op een computer kunt wijzigen. Elk kwartier vraagt de
 * app welke dat zijn, en stuurt hij alleen wat nieuw of anders is. Wat er dan mee gebeurt beslist de cloud: src/bijhouden/telefoon.ts.
 */
final class TelefoonAgenda {
    private TelefoonAgenda() {}

    private static final int STAPEL = 100, STAPEL_TEKENS = 1_500_000, MAX_ICS = 2_000_000;

    static boolean permitted(Context c) { return c.checkSelfPermission("android.permission.READ_CALENDAR") == PackageManager.PERMISSION_GRANTED; }

    /** Nummer → agenda. Zonder die van Eigen Cloud zelf, en zonder agenda's die de telefoon niet bijwerkt: daar staat niets (meer) in. */
    private static Map<String, PhoneCalendar.Cal> agendas(Context c) throws IOException {
        Map<String, PhoneCalendar.Cal> uit = new LinkedHashMap<>();
        for (PhoneCalendar.Cal k : PhoneCalendar.lees(c)) {
            if (k.ours() || !k.sync && !CalendarContract.ACCOUNT_TYPE_LOCAL.equals(k.accountType)) continue;
            String nr = AgendaRegels.nummer(k.accountType, k.account, k.owner, k.name);
            PhoneCalendar.Cal al = uit.get(nr);
            if (al == null || k.access > al.access) uit.put(nr, k);
        }
        return uit;
    }

    private static List<Object> lijst(Map<String, PhoneCalendar.Cal> agendas) {
        List<Object> uit = new ArrayList<>();
        for (Map.Entry<String, PhoneCalendar.Cal> e : agendas.entrySet()) {
            PhoneCalendar.Cal k = e.getValue();
            uit.add(Json.obj("extern", e.getKey(), "naam", k.name.length() > 500 ? k.name.substring(0, 500) : k.name, "kleur", String.format(java.util.Locale.ROOT, "#%06x", k.color & 0xffffff),
                    "eigen", k.access >= CalendarContract.Calendars.CAL_ACCESS_OWNER, "voorstel", k.writable() && !AgendaRegels.vanzelf(k.owner)));
        }
        return uit;
    }

    /** Voor het scherm: alles wat er te kiezen is. Het scherm geeft het door aan de cloud, die de keuze bewaart. */
    static Map<String, Object> scherm(Context c) {
        Map<String, Object> uit = Json.obj("permitted", permitted(c), "toestel", TelefoonContacten.toestel(c), "agendas", Json.list());
        if (!permitted(c)) return uit;
        try {
            uit.put("agendas", lijst(agendas(c)));
        } catch (IOException | RuntimeException e) {
            uit.put("error", e.getMessage());
        }
        return uit;
    }

    static void run(Context c, CloudApi api) throws IOException {
        if (!Prefs.flag(c, Prefs.CALENDAR_IN) || Clouds.weg(c)) return;
        if (!permitted(c)) throw new IOException("De app mag je agenda niet meer lezen. Zet deze keuze uit en weer aan.");
        Map<String, PhoneCalendar.Cal> agendas = agendas(c);
        String pad = "/api/bijhouden/telefoon/" + TelefoonContacten.toestel(c);
        Object er;
        try {
            er = api.sendJson("POST", pad, Json.obj("agendas", lijst(agendas)));
        } catch (CloudApi.Refused e) {
            throw e.status == 404 ? new IOException("Je cloud kan dit nog niet. Het begint vanzelf zodra je cloud is bijgewerkt.") : e;
        }
        int aantal = 0, afspraken = 0;
        List<Object> gekozen = Json.listAt(er, "agendas");
        for (Object o : gekozen == null ? Json.list() : gekozen) {
            PhoneCalendar.Cal k = agendas.get(Json.str(o, "extern"));
            Number id = Json.num(o, "id");
            if (k == null || id == null) continue;
            List<Reeks> reeksen = AgendaRegels.reeksen(PhoneCalendar.voorCloud(c, k));
            aantal++; afspraken += reeksen.size();
            String merk = AgendaRegels.merk(reeksen);
            if (!merk.equals(Json.str(o, "merk"))) stuur(api, pad + "/" + id.longValue(), reeksen, merk);
        }
        Prefs.setNum(c, "calendarIn.last", System.currentTimeMillis());
        Prefs.setNum(c, "calendarIn.agendas", aantal);
        Prefs.setNum(c, "calendarIn.count", afspraken);
        Prefs.setStr(c, "calendarIn.error", null);
    }

    private static void stuur(CloudApi api, String pad, List<Reeks> reeksen, String merk) throws IOException {
        Object er = api.getOrNull(pad);
        if (er == null) return; // net uitgezet, of een andere telefoon doet deze agenda nu
        Map<String, Object> bekend = Json.map(er, "stand");
        List<Object> ids = new ArrayList<>(), stapel = new ArrayList<>();
        int zwaar = 0;
        for (Reeks r : reeksen) {
            ids.add(r.id);
            if (bekend != null && r.versie.equals(bekend.get(r.id)) || r.ics.length() > MAX_ICS) continue;
            if (!stapel.isEmpty() && (stapel.size() >= STAPEL || zwaar + r.ics.length() > STAPEL_TEKENS)) { api.sendJson("POST", pad, Json.obj("afspraken", stapel)); stapel = new ArrayList<>(); zwaar = 0; }
            stapel.add(Json.obj("id", r.id, "versie", r.versie, "ics", r.ics));
            zwaar += r.ics.length();
        }
        if (!stapel.isEmpty()) api.sendJson("POST", pad, Json.obj("afspraken", stapel));
        // Pas als alles over is: wat hier niet bij staat, geldt als weg op de telefoon.
        api.sendJson("POST", pad + "/klaar", Json.obj("ids", ids, "merk", merk));
    }
}
