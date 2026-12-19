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

    static final String ACCOUNT = "Eigen Cloud";
    private static final long PAST = 60L * 86_400_000, FUTURE = 330L * 86_400_000;

    static boolean permitted(Context c) {
        return c.checkSelfPermission("android.permission.READ_CALENDAR") == PackageManager.PERMISSION_GRANTED
                && c.checkSelfPermission("android.permission.WRITE_CALENDAR") == PackageManager.PERMISSION_GRANTED;
    }

    private static Uri asSync(Uri u) {
        return u.buildUpon().appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, ACCOUNT)
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL).build();
    }

    private static long calendarId(ContentResolver cr, boolean create) {
        try (Cursor cur = cr.query(CalendarContract.Calendars.CONTENT_URI, new String[]{CalendarContract.Calendars._ID},
                CalendarContract.Calendars.ACCOUNT_NAME + " = ? AND " + CalendarContract.Calendars.ACCOUNT_TYPE + " = ?",
                new String[]{ACCOUNT, CalendarContract.ACCOUNT_TYPE_LOCAL}, null)) {
            if (cur != null && cur.moveToFirst()) return cur.getLong(0);
        }
        if (!create) return -1;
        ContentValues v = new ContentValues();
        v.put(CalendarContract.Calendars.ACCOUNT_NAME, ACCOUNT);
        v.put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL);
        v.put(CalendarContract.Calendars.NAME, "eigen-cloud");
        v.put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, "Eigen Cloud");
        v.put(CalendarContract.Calendars.CALENDAR_COLOR, 0xff3f6f4a);
        v.put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER);
        v.put(CalendarContract.Calendars.OWNER_ACCOUNT, ACCOUNT);
        v.put(CalendarContract.Calendars.VISIBLE, 1);
        v.put(CalendarContract.Calendars.SYNC_EVENTS, 1);
        v.put(CalendarContract.Calendars.CALENDAR_TIME_ZONE, TimeZone.getDefault().getID());
        Uri u = cr.insert(asSync(CalendarContract.Calendars.CONTENT_URI), v);
        return u == null ? -1 : ContentUris.parseId(u);
    }

    /** Agenda van de telefoon weghalen (als je de koppeling uitzet). */
    static void remove(Context c) {
        if (!permitted(c)) return;
        ContentResolver cr = c.getContentResolver();
        long id = calendarId(cr, false);
        if (id >= 0) cr.delete(asSync(ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, id)), null, null);
    }

    /**
     * Wat je op de telefoon veranderde naar de cloud sturen. Elke verwerkte rij gaat daarna weg op de telefoon; het
     * ophalen zet hem terug zoals de cloud hem nu heeft. Geeft het aantal verwerkte rijen terug.
     */
    private static int pushLocal(Context c, CloudApi api, ContentResolver cr, long cal) throws IOException {
        String[] cols = {CalendarContract.Events._ID, CalendarContract.Events.SYNC_DATA1, CalendarContract.Events.SYNC_DATA3, CalendarContract.Events.DELETED,
                CalendarContract.Events.TITLE, CalendarContract.Events.EVENT_LOCATION, CalendarContract.Events.DESCRIPTION,
                CalendarContract.Events.DTSTART, CalendarContract.Events.DTEND, CalendarContract.Events.ALL_DAY};
        List<Long> handled = new ArrayList<>();
        String problem = null;
        try (Cursor cur = cr.query(asSync(CalendarContract.Events.CONTENT_URI), cols,
                CalendarContract.Events.CALENDAR_ID + " = ? AND " + CalendarContract.Events.DIRTY + " = 1", new String[]{String.valueOf(cal)}, null)) {
            while (cur != null && cur.moveToNext()) {
                long row = cur.getLong(0);
                String key = cur.getString(1);
                boolean recurring = "r".equals(cur.getString(2)), deleted = cur.getInt(3) == 1, allDay = cur.getInt(9) == 1;
                long start = cur.getLong(7), end = cur.isNull(8) ? start + (allDay ? 86_400_000L : 3_600_000L) : cur.getLong(8);
                String id = key == null ? null : key.substring(0, key.indexOf(':') < 0 ? key.length() : key.indexOf(':'));
                String occurrence = key == null || key.indexOf(':') < 0 ? null : key.substring(key.indexOf(':') + 1);
                Map<String, Object> body = Json.obj("title", cur.isNull(4) || cur.getString(4).trim().isEmpty() ? "(geen titel)" : cur.getString(4),
                        "location", cur.isNull(5) ? null : cur.getString(5), "description", cur.isNull(6) ? null : cur.getString(6),
                        "start", start, "end", Math.max(end, start), "all_day", allDay);
                try {
                    if (key == null) {
                        if (!deleted) api.sendJson("POST", "/api/events", body);
                    } else if (deleted) {
                        api.sendJson("DELETE", "/api/events/" + id + (recurring && occurrence != null ? "?occurrence=" + occurrence : ""), null);
                    } else if (recurring) {
                        problem = "Een herhalende afspraak wijzig je in Eigen Cloud. Op de telefoon kun je één keer wel verwijderen.";
                    } else {
                        api.sendJson("PATCH", "/api/events/" + id, body);
                    }
                } catch (CloudApi.NotLoggedIn e) {
                    throw e;
                } catch (IOException e) {
                    // Bijv. een gedeelde agenda die je alleen mag lezen: de cloud wint, de telefoon volgt weer.
                    problem = "Een wijziging op de telefoon kon niet naar je cloud: " + e.getMessage();
                }
                handled.add(row);
            }
        }
        for (long row : handled) cr.delete(asSync(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, row)), null, null);
        Prefs.setStr(c, "calendar.error", problem);
        return handled.size();
    }

    /** Haalt de afspraken op en past alleen de verschillen toe. Geeft het aantal afspraken terug. */
    static int run(Context c, CloudApi api) throws IOException {
        if (!Prefs.flag(c, Prefs.CALENDAR) || !permitted(c)) return -1;
        long now = System.currentTimeMillis();
        List<Object> events = Json.asList(api.getJson("/api/events?from=" + (now - PAST) + "&to=" + (now + FUTURE)));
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
        ContentResolver cr = c.getContentResolver();
        long cal = calendarId(cr, true);
        if (cal < 0) throw new IOException("Agenda aanmaken op de telefoon lukt niet");
        // Oudere versies maakten de agenda alleen-lezen; nu mag je hem op de telefoon wijzigen.
        ContentValues access = new ContentValues();
        access.put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER);
        cr.update(asSync(ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, cal)), access, null, null);
        if (pushLocal(c, api, cr, cal) > 0) {
            events = Json.asList(api.getJson("/api/events?from=" + (now - PAST) + "&to=" + (now + FUTURE)));
            if (events == null) throw new IOException("Onverwacht antwoord van /api/events");
            if (!skip.isEmpty()) {
                List<Object> kept = new ArrayList<>();
                for (Object o : events) if (!skip.contains(Json.jsString(Json.path(o, "calendar_id")))) kept.add(o);
                events = kept;
            }
        }

        // Wat staat er al? sleutel (SYNC_DATA1) → [rij-id, inhoud-hash (SYNC_DATA2)]
        Map<String, long[]> have = new HashMap<>();
        Map<String, String> haveHash = new HashMap<>();
        try (Cursor cur = cr.query(asSync(CalendarContract.Events.CONTENT_URI), new String[]{CalendarContract.Events._ID, CalendarContract.Events.SYNC_DATA1, CalendarContract.Events.SYNC_DATA2},
                CalendarContract.Events.CALENDAR_ID + " = ?", new String[]{String.valueOf(cal)}, null)) {
            while (cur != null && cur.moveToNext()) {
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
            String hash = Bytes.sha256Hex(Bytes.utf8(Json.stringify(Json.obj("t", e.get("title"), "l", e.get("location"), "d", e.get("description"),
                    "s", e.get("occurrence_start"), "e", e.get("occurrence_end"), "a", e.get("all_day"), "r", e.get("reminder_min"))))).substring(0, 16);
            long[] existing = have.remove(key);
            if (existing != null && hash.equals(haveHash.get(key))) continue;
            if (existing != null) deletes.add(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, existing[0]));
            boolean allDay = Json.truthy(e.get("all_day"));
            ContentValues v = new ContentValues();
            v.put(CalendarContract.Events.CALENDAR_ID, cal);
            v.put(CalendarContract.Events.TITLE, Json.jsString(e.get("title")));
            if (e.get("location") != null) v.put(CalendarContract.Events.EVENT_LOCATION, Json.jsString(e.get("location")));
            if (e.get("description") != null) v.put(CalendarContract.Events.DESCRIPTION, Json.jsString(e.get("description")));
            v.put(CalendarContract.Events.DTSTART, Json.num(e, "occurrence_start").longValue());
            v.put(CalendarContract.Events.DTEND, Json.num(e, "occurrence_end").longValue());
            v.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
            // Hele dagen staan in de cloud op middernacht UTC; zo verschuiven ze niet.
            v.put(CalendarContract.Events.EVENT_TIMEZONE, allDay ? "UTC" : TimeZone.getDefault().getID());
            Number rem = Json.num(e, "reminder_min");
            v.put(CalendarContract.Events.HAS_ALARM, rem != null ? 1 : 0);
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
                batch.add(ContentProviderOperation.newDelete(asSync(d)).build());
                if (batch.size() >= 200) { cr.applyBatch(CalendarContract.AUTHORITY, batch); batch = new ArrayList<>(); }
            }
            for (int i = 0; i < inserts.size(); i++) {
                int index = batch.size();
                batch.add(ContentProviderOperation.newInsert(asSync(CalendarContract.Events.CONTENT_URI)).withValues(inserts.get(i)).build());
                Integer rem = reminders.get(i);
                if (rem != null) {
                    batch.add(ContentProviderOperation.newInsert(asSync(CalendarContract.Reminders.CONTENT_URI))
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
