package nl.eigencloud.app;

import android.content.ContentProviderOperation;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Zet je cloud-agenda in de agenda-app van de telefoon, in twee richtingen: wat je in de agenda-app maakt, wijzigt of
 * verwijdert in de agenda "Eigen Cloud", gaat bij de volgende ronde naar je cloud (Android markeert zulke rijen als DIRTY).
 * Daarna halen we alles opnieuw op, dus de cloud blijft leidend. Herhalende afspraken staan op de telefoon als losse
 * keren: één keer verwijderen kan, een herhaling wijzigen doe je in Eigen Cloud. Werkt met een lokale agenda; er is
 * geen Google-account voor nodig.
 */
final class CalendarSync {
    private CalendarSync() {}

    private static final long PAST = 60L * 86_400_000, FUTURE = 330L * 86_400_000;

    static boolean permitted(Context c) {
        return c.checkSelfPermission("android.permission.READ_CALENDAR") == PackageManager.PERMISSION_GRANTED
                && c.checkSelfPermission("android.permission.WRITE_CALENDAR") == PackageManager.PERMISSION_GRANTED;
    }

    /** {@code rekening}: het account van deze cloud op de telefoon ({@link Clouds#rekening}). */
    private static Uri asSync(Uri u, String rekening) {
        return u.buildUpon().appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, rekening)
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL).build();
    }

    private static long calendarId(ContentResolver cr, String rekening, boolean create) {
        try (Cursor cur = cr.query(CalendarContract.Calendars.CONTENT_URI, new String[]{CalendarContract.Calendars._ID},
                CalendarContract.Calendars.ACCOUNT_NAME + " = ? AND " + CalendarContract.Calendars.ACCOUNT_TYPE + " = ?",
                new String[]{rekening, CalendarContract.ACCOUNT_TYPE_LOCAL}, null)) {
            if (cur != null && cur.moveToFirst()) return cur.getLong(0);
        }
        if (!create) return -1;
        ContentValues v = new ContentValues();
        v.put(CalendarContract.Calendars.ACCOUNT_NAME, rekening);
        v.put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL);
        v.put(CalendarContract.Calendars.NAME, "eigen-cloud");
        v.put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, rekening);
        v.put(CalendarContract.Calendars.CALENDAR_COLOR, 0xff3f6f4a);
        v.put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER);
        v.put(CalendarContract.Calendars.OWNER_ACCOUNT, rekening);
        v.put(CalendarContract.Calendars.VISIBLE, 1);
        v.put(CalendarContract.Calendars.SYNC_EVENTS, 1);
        v.put(CalendarContract.Calendars.CALENDAR_TIME_ZONE, TimeZone.getDefault().getID());
        Uri u = cr.insert(asSync(CalendarContract.Calendars.CONTENT_URI, rekening), v);
        return u == null ? -1 : ContentUris.parseId(u);
    }

    /** Agenda van de telefoon weghalen (als je de koppeling uitzet). */
    static void remove(Context c, String rekening) {
        if (!permitted(c)) return;
        ContentResolver cr = c.getContentResolver();
        long id = calendarId(cr, rekening, false);
        if (id >= 0) cr.delete(asSync(ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, id), rekening), null, null);
    }

    /** Een rij die op de telefoon is gemaakt, gewijzigd of verwijderd. */
    private static final class Local {
        long row, start, end, original;
        String key, rrule, zone, title, location, description;
        Long originalTime;
        boolean recurring, deleted, allDay, cancelled;
    }

    /** Duur zoals Android hem bewaart bij een herhalende afspraak: "P3600S", "PT1H30M", "P1D", "P2W". Onleesbaar = -1. */
    static long durationMs(String d) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("P(?:(\\d+)W)?(?:(\\d+)D)?T?(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?").matcher(d == null ? "" : d.trim());
        if (!m.matches()) return -1;
        long[] unit = {7 * 86_400_000L, 86_400_000L, 3_600_000L, 60_000L, 1000L};
        long ms = 0;
        for (int i = 0; i < unit.length; i++) if (m.group(i + 1) != null) ms += Long.parseLong(m.group(i + 1)) * unit[i];
        return ms;
    }

    private static List<Local> dirty(ContentResolver cr, String rekening, long cal) {
        String[] cols = {CalendarContract.Events._ID, CalendarContract.Events.SYNC_DATA1, CalendarContract.Events.SYNC_DATA3, CalendarContract.Events.DELETED,
                CalendarContract.Events.TITLE, CalendarContract.Events.EVENT_LOCATION, CalendarContract.Events.DESCRIPTION,
                CalendarContract.Events.DTSTART, CalendarContract.Events.DTEND, CalendarContract.Events.ALL_DAY,
                CalendarContract.Events.RRULE, CalendarContract.Events.DURATION, CalendarContract.Events.EVENT_TIMEZONE,
                CalendarContract.Events.ORIGINAL_ID, CalendarContract.Events.ORIGINAL_INSTANCE_TIME, CalendarContract.Events.STATUS};
        List<Local> out = new ArrayList<>();
        // Eerst de afspraken zelf, daarna de uitzonderingen op een herhaling (die verwijzen ernaar).
        try (Cursor cur = cr.query(asSync(CalendarContract.Events.CONTENT_URI, rekening), cols,
                CalendarContract.Events.CALENDAR_ID + " = ? AND " + CalendarContract.Events.DIRTY + " = 1", new String[]{String.valueOf(cal)},
                CalendarContract.Events.ORIGINAL_ID + " IS NOT NULL, " + CalendarContract.Events._ID)) {
            while (cur != null && cur.moveToNext()) {
                Local l = new Local();
                l.row = cur.getLong(0);
                l.key = cur.getString(1);
                l.recurring = "r".equals(cur.getString(2));
                l.deleted = cur.getInt(3) == 1;
                l.title = cur.isNull(4) || cur.getString(4).trim().isEmpty() ? "(geen titel)" : cur.getString(4);
                l.location = cur.getString(5);
                l.description = cur.getString(6);
                l.allDay = cur.getInt(9) == 1;
                l.rrule = cur.getString(10);
                if (l.rrule != null && l.rrule.trim().isEmpty()) l.rrule = null;
                l.start = cur.getLong(7);
                long duration = durationMs(cur.getString(11)); // een herhaling heeft op Android een duur in plaats van een einde
                l.end = !cur.isNull(8) ? cur.getLong(8) : l.start + (duration > 0 ? duration : l.allDay ? 86_400_000L : 3_600_000L);
                if (l.end < l.start) l.end = l.start;
                l.zone = cur.getString(12);
                l.original = cur.isNull(13) ? -1 : cur.getLong(13);
                l.originalTime = cur.isNull(14) ? null : cur.getLong(14);
                l.cancelled = !cur.isNull(15) && cur.getInt(15) == CalendarContract.Events.STATUS_CANCELED;
                out.add(l);
            }
        }
        return out;
    }

    /** Eerste herinnering (minuten vooraf) die op de telefoon bij deze afspraak staat, of null. */
    private static Integer reminder(ContentResolver cr, long event) {
        try (Cursor r = cr.query(CalendarContract.Reminders.CONTENT_URI, new String[]{CalendarContract.Reminders.MINUTES},
                CalendarContract.Reminders.EVENT_ID + " = ?", new String[]{String.valueOf(event)}, CalendarContract.Reminders.MINUTES)) {
            if (r == null || !r.moveToFirst()) return null;
            int min = r.getInt(0);
            return min < 0 ? 15 : min; // -1 = "standaard" van de agenda-app
        }
    }

    /**
     * Wat je op de telefoon veranderde naar de cloud sturen. Elke rij die de cloud heeft (of beslist weigert) gaat daarna
     * weg op de telefoon; het ophalen zet hem terug zoals de cloud hem nu heeft. Is de cloud niet bereikbaar, dan blijft
     * alles staan voor de volgende ronde. Geeft het aantal verwerkte rijen terug.
     */
    private static int pushLocal(Context c, CloudApi api, ContentResolver cr, String rekening, long cal) throws IOException {
        String problem = null;
        int handled = 0;
        Map<Long, String> made = new HashMap<>(); // rij van een nieuwe afspraak → nummer in de cloud
        for (Local l : dirty(cr, rekening, cal)) {
            String id = l.key == null ? null : l.key.substring(0, l.key.indexOf(':') < 0 ? l.key.length() : l.key.indexOf(':'));
            String occurrence = l.key == null || l.key.indexOf(':') < 0 ? null : l.key.substring(l.key.indexOf(':') + 1);
            Map<String, Object> body = Json.obj("title", l.title, "location", l.location, "description", l.description,
                    "start", l.start, "end", l.end, "all_day", l.allDay, "reminder_min", l.deleted ? null : reminder(cr, l.row));
            try {
                if (l.key == null) {
                    // Een keer van een herhaling die je op de telefoon maakte en meteen wijzigde of weghaalde.
                    if (l.original >= 0 && l.originalTime != null && made.containsKey(l.original))
                        api.sendJson("DELETE", "/api/events/" + made.get(l.original) + "?occurrence=" + l.originalTime, null);
                    if (!l.deleted && !l.cancelled) {
                        if (l.rrule != null) body.put("rrule", l.rrule);
                        if (!l.allDay && l.zone != null && !l.zone.isEmpty()) body.put("tz", l.zone);
                        Object res = api.sendJson("POST", "/api/events", body);
                        made.put(l.row, Json.jsString(Json.path(res, "id")));
                    }
                } else if (l.deleted) {
                    api.sendJson("DELETE", "/api/events/" + id + (l.recurring && occurrence != null ? "?occurrence=" + occurrence : ""), null);
                } else if (l.recurring) {
                    problem = "Een herhalende afspraak wijzig je in Eigen Cloud. Op de telefoon kun je één keer wel verwijderen.";
                } else {
                    api.sendJson("PATCH", "/api/events/" + id, body);
                }
            } catch (CloudApi.Refused e) {
                if (!e.definitief()) throw e;
                // Bijv. een gedeelde agenda die je alleen mag lezen: de cloud wint, de telefoon volgt weer.
                if (!(l.deleted && e.status == 404)) problem = "Een wijziging op de telefoon kon niet naar je cloud: " + e.getMessage();
            }
            cr.delete(asSync(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, l.row), rekening), null, null);
            handled++;
        }
        Prefs.setStr(c, "calendar.error", problem);
        return handled;
    }

    /** Wat er volgens je cloud in de agenda Eigen Cloud op deze telefoon hoort te staan. */
    private static List<Object> afspraken(Context c, CloudApi api, long now) throws IOException {
        // Wat van deze telefoon zelf komt (TelefoonAgenda) staat al in de agenda-app en hoeft er niet nog eens bij.
        String pad = "/api/events?from=" + (now - PAST) + "&to=" + (now + FUTURE) + (Prefs.num(c, "calendarIn.last") > 0 ? "&toestel=" + TelefoonContacten.toestel(c) : "");
        List<Object> events = Json.asList(api.getJson(pad));
        if (events == null) throw new IOException("Onverwacht antwoord van /api/events");
        // Staat Google Agenda zelf al op de telefoon (Android synchroniseert hem), dan de in de cloud gevolgde
        // Google-agenda's ("Google: …") niet nog eens als Eigen Cloud tonen: anders staat alles dubbel.
        java.util.Set<Object> skip = new java.util.HashSet<>();
        if (OnPhonePrefs.flag(c, OnPhonePrefs.CAL_SKIP_FOLLOWED) && PhoneCalendar.googleSynced(c)) {
            List<Object> cals = Json.asList(api.getJson("/api/calendars"));
            if (cals != null) for (Object o : cals) {
                String name = Json.str(o, "name");
                if (name != null && name.startsWith("Google: ")) skip.add(Json.jsString(Json.path(o, "id")));
            }
        }
        if (!skip.isEmpty()) {
            List<Object> kept = new ArrayList<>();
            for (Object o : events) if (!skip.contains(Json.jsString(Json.path(o, "calendar_id")))) kept.add(o);
            events = kept;
        }
        return events;
    }

    // ───────── Zelfcontrole: staat aan twee kanten hetzelfde? ─────────

    /** Een dag speling aan de randen: wat daar net in of uit schuift, zegt niets. */
    private static boolean binnen(long start, long now) { return start > now - PAST + 86_400_000L && start < now + FUTURE - 86_400_000L; }

    /** Bij een hele dag alleen de dag waarop hij begint: het uur en het eind zet elke telefoon net anders neer. */
    private static String inhoud(String titel, long start, long eind, boolean heleDag) { return titel + "\n" + (heleDag ? "dag " + Math.floorDiv(start, 86_400_000L) : start + "\n" + eind); }

    static Map<String, String> inCloud(Context c, CloudApi api, long now) throws IOException {
        Map<String, String> uit = new HashMap<>();
        for (Object o : afspraken(c, api, now)) {
            Number start = Json.num(o, "occurrence_start"), eind = Json.num(o, "occurrence_end");
            if (start == null || eind == null || !binnen(start.longValue(), now)) continue;
            uit.put(Json.jsString(Json.path(o, "id")) + ":" + Json.jsString(Json.path(o, "occurrence_start")),
                    inhoud(Json.jsString(Json.path(o, "title")), start.longValue(), eind.longValue(), Json.truthy(Json.path(o, "all_day"))));
        }
        return uit;
    }

    /** Wat er echt in de agenda-app staat, niet wat we denken dat we erin zetten. */
    static Map<String, String> hier(Context c, long now) {
        Map<String, String> uit = new HashMap<>();
        ContentResolver cr = c.getContentResolver();
        long cal = calendarId(cr, Clouds.rekening(c), false);
        // DIRTY is leeg (niet 0) bij wat de app er zelf in zette: dus hier nalopen, niet in de vraag.
        try (Cursor cur = cr.query(asSync(CalendarContract.Events.CONTENT_URI, Clouds.rekening(c)), new String[]{CalendarContract.Events.SYNC_DATA1, CalendarContract.Events.TITLE, CalendarContract.Events.DTSTART,
                CalendarContract.Events.DTEND, CalendarContract.Events.ALL_DAY, CalendarContract.Events.DIRTY, CalendarContract.Events.DELETED}, CalendarContract.Events.CALENDAR_ID + " = ?", new String[]{String.valueOf(cal)}, null)) {
            while (cur != null && cur.moveToNext()) if (!cur.isNull(0) && cur.getInt(5) != 1 && cur.getInt(6) != 1 && binnen(cur.getLong(2), now))
                uit.put(cur.getString(0), inhoud(cur.getString(1), cur.getLong(2), cur.getLong(3), cur.getInt(4) == 1));
        }
        return uit;
    }

    /** Hoeveel je in de agenda-app wijzigde dat nog niet naar je cloud is. */
    static int wacht(Context c) {
        ContentResolver cr = c.getContentResolver();
        long cal = calendarId(cr, Clouds.rekening(c), false);
        return cal < 0 ? 0 : dirty(cr, Clouds.rekening(c), cal).size();
    }

    /** Haalt de afspraken op en past alleen de verschillen toe. Geeft het aantal afspraken terug. */
    static int run(Context c, CloudApi api) throws IOException {
        if (!Prefs.flag(c, Prefs.CALENDAR) || !permitted(c)) return -1;
        long now = System.currentTimeMillis();
        List<Object> events = afspraken(c, api, now);
        ContentResolver cr = c.getContentResolver();
        if (Clouds.weg(c)) return -1; // intussen losgekoppeld: de agenda niet opnieuw maken
        String rekening = Clouds.rekening(c);
        long cal = calendarId(cr, rekening, true);
        if (cal < 0) throw new IOException("Agenda aanmaken op de telefoon lukt niet");
        // Oudere versies maakten de agenda alleen-lezen; nu mag je hem op de telefoon wijzigen.
        ContentValues access = new ContentValues();
        access.put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER);
        cr.update(asSync(ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, cal), rekening), access, null, null);
        if (pushLocal(c, api, cr, rekening, cal) > 0) events = afspraken(c, api, now);

        // Wat staat er al? sleutel (SYNC_DATA1) → [rij-id, inhoud-hash (SYNC_DATA2)]
        Map<String, long[]> have = new HashMap<>();
        Map<String, String> haveHash = new HashMap<>();
        java.util.Set<String> busy = new java.util.HashSet<>(); // net op de telefoon gewijzigd: pas de volgende ronde
        try (Cursor cur = cr.query(asSync(CalendarContract.Events.CONTENT_URI, rekening), new String[]{CalendarContract.Events._ID, CalendarContract.Events.SYNC_DATA1, CalendarContract.Events.SYNC_DATA2, CalendarContract.Events.DIRTY},
                CalendarContract.Events.CALENDAR_ID + " = ?", new String[]{String.valueOf(cal)}, null)) {
            while (cur != null && cur.moveToNext()) {
                if (cur.getInt(3) == 1) { if (!cur.isNull(1)) busy.add(cur.getString(1)); continue; }
                have.put(cur.getString(1), new long[]{cur.getLong(0)});
                haveHash.put(cur.getString(1), cur.getString(2));
            }
        }

        // Eerst verzamelen wat er moet gebeuren; daarna in porties toepassen.
        List<Uri> deletes = new ArrayList<>();
        List<ContentValues> inserts = new ArrayList<>();
        List<Integer> reminders = new ArrayList<>();
        for (Object o : events) {
            Map<String, Object> e = Json.asMap(o);
            if (e == null || Json.num(e, "occurrence_start") == null || Json.num(e, "occurrence_end") == null) continue;
            String key = Json.jsString(e.get("id")) + ":" + Json.jsString(e.get("occurrence_start"));
            if (busy.contains(key)) continue;
            // "v" ophogen = alle rijen één keer opnieuw zetten (2: met _SYNC_ID en altijd een plaats).
            String hash = Bytes.sha256Hex(Bytes.utf8(Json.stringify(Json.obj("v", 2, "t", e.get("title"), "l", e.get("location"), "d", e.get("description"),
                    "s", e.get("occurrence_start"), "e", e.get("occurrence_end"), "a", e.get("all_day"), "r", e.get("reminder_min"))))).substring(0, 16);
            long[] existing = have.remove(key);
            if (existing != null && hash.equals(haveHash.get(key))) continue;
            if (existing != null) deletes.add(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, existing[0]));
            boolean allDay = Json.truthy(e.get("all_day"));
            ContentValues v = new ContentValues();
            v.put(CalendarContract.Events.CALENDAR_ID, cal);
            v.put(CalendarContract.Events.TITLE, Json.jsString(e.get("title")));
            // Nooit leeg laten (NULL): de agenda-app van kaal Android loopt daarop vast bij een herinnering.
            v.put(CalendarContract.Events.EVENT_LOCATION, e.get("location") == null ? "" : Json.jsString(e.get("location")));
            if (e.get("description") != null) v.put(CalendarContract.Events.DESCRIPTION, Json.jsString(e.get("description")));
            v.put(CalendarContract.Events.DTSTART, Json.num(e, "occurrence_start").longValue());
            v.put(CalendarContract.Events.DTEND, Json.num(e, "occurrence_end").longValue());
            v.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
            // Hele dagen staan in de cloud op middernacht UTC; zo verschuiven ze niet.
            v.put(CalendarContract.Events.EVENT_TIMEZONE, allDay ? "UTC" : TimeZone.getDefault().getID());
            Number rem = Json.num(e, "reminder_min");
            v.put(CalendarContract.Events.HAS_ALARM, rem != null ? 1 : 0);
            // Zonder _SYNC_ID wist Android een verwijderde afspraak spoorloos, en zetten wij hem de volgende ronde terug.
            v.put(CalendarContract.Events._SYNC_ID, key);
            v.put(CalendarContract.Events.SYNC_DATA1, key);
            v.put(CalendarContract.Events.SYNC_DATA2, hash);
            v.put(CalendarContract.Events.SYNC_DATA3, e.get("rrule") != null && !Json.jsString(e.get("rrule")).isEmpty() ? "r" : "");
            inserts.add(v);
            reminders.add(rem == null ? null : rem.intValue());
        }
        for (long[] gone : have.values()) deletes.add(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, gone[0]));

        try {
            ArrayList<ContentProviderOperation> batch = new ArrayList<>();
            for (Uri d : deletes) {
                batch.add(ContentProviderOperation.newDelete(asSync(d, rekening)).build());
                if (batch.size() >= 200) { cr.applyBatch(CalendarContract.AUTHORITY, batch); batch = new ArrayList<>(); }
            }
            for (int i = 0; i < inserts.size(); i++) {
                int index = batch.size();
                batch.add(ContentProviderOperation.newInsert(asSync(CalendarContract.Events.CONTENT_URI, rekening)).withValues(inserts.get(i)).build());
                Integer rem = reminders.get(i);
                if (rem != null) {
                    batch.add(ContentProviderOperation.newInsert(asSync(CalendarContract.Reminders.CONTENT_URI, rekening))
                            .withValueBackReference(CalendarContract.Reminders.EVENT_ID, index)
                            .withValue(CalendarContract.Reminders.MINUTES, rem)
                            .withValue(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
                            .build());
                }
                if (batch.size() >= 200) { cr.applyBatch(CalendarContract.AUTHORITY, batch); batch = new ArrayList<>(); }
            }
            if (!batch.isEmpty()) cr.applyBatch(CalendarContract.AUTHORITY, batch);
        } catch (android.os.RemoteException | android.content.OperationApplicationException e) {
            throw new IOException("Agenda bijwerken op de telefoon mislukt: " + e.getMessage(), e);
        }
        Prefs.setNum(c, "calendar.last", System.currentTimeMillis());
        Prefs.setNum(c, "calendar.count", events.size());
        return events.size();
    }
}
