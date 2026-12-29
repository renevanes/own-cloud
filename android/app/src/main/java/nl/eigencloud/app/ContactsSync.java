package nl.eigencloud.app;

import android.accounts.Account;
import android.accounts.AccountManager;
import android.content.ContentProviderOperation;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.provider.ContactsContract.CommonDataKinds.Email;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.ContactsContract.CommonDataKinds.Photo;
import android.provider.ContactsContract.CommonDataKinds.StructuredName;
import android.provider.ContactsContract.Data;
import android.provider.ContactsContract.RawContacts;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Zet je cloud-contacten in de contacten-app van de telefoon, in twee richtingen, onder een eigen account
 * "Eigen Cloud" (Instellingen → Accounts). Wat je in de contacten-app bij dat account maakt, wijzigt of verwijdert,
 * gaat bij de volgende ronde naar je cloud; daarna halen we alles opnieuw op, dus de cloud blijft leidend. Per contact
 * gaan naam, één mailadres en één telefoonnummer mee (zoals in de cloud). De foto gaat alleen van de cloud naar de telefoon.
 */
final class ContactsSync {
    private ContactsSync() {}

    static final String ACCOUNT_TYPE = "nl.eigencloud.app";

    /** Het account van deze cloud ({@link Clouds#rekening}). */
    static Account account(Context c) { return new Account(Clouds.rekening(c), ACCOUNT_TYPE); }

    static boolean permitted(Context c) {
        return c.checkSelfPermission("android.permission.READ_CONTACTS") == PackageManager.PERMISSION_GRANTED
                && c.checkSelfPermission("android.permission.WRITE_CONTACTS") == PackageManager.PERMISSION_GRANTED;
    }

    private static Uri asSync(Uri u, String rekening) {
        return u.buildUpon().appendQueryParameter(ContactsContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(RawContacts.ACCOUNT_NAME, rekening)
                .appendQueryParameter(RawContacts.ACCOUNT_TYPE, ACCOUNT_TYPE).build();
    }

    /** Maakt het account (eenmalig). Synchroniseren doet de app zelf, niet Android. */
    static void ensureAccount(Context c) {
        AccountManager am = AccountManager.get(c);
        Account a = account(c);
        if (!java.util.Arrays.asList(am.getAccountsByType(ACCOUNT_TYPE)).contains(a)) am.addAccountExplicitly(a, null, (Bundle) null);
        ContentResolver.setIsSyncable(a, ContactsContract.AUTHORITY, 1);
        ContentResolver.setSyncAutomatically(a, ContactsContract.AUTHORITY, false);
    }

    /** Contacten van de telefoon weghalen (als je de koppeling uitzet): het account gaat weg, met zijn contacten. */
    static void remove(Context c, String rekening) {
        AccountManager.get(c).removeAccountExplicitly(new Account(rekening, ACCOUNT_TYPE));
    }

    private static final class Local { long row; String id; long revision; boolean deleted; String name = "", email = "", phone = ""; }

    private static List<Local> dirty(ContentResolver cr, String rekening) {
        List<Local> out = new ArrayList<>();
        Map<Long, Local> byRow = new HashMap<>();
        try (Cursor cur = cr.query(asSync(RawContacts.CONTENT_URI, rekening), new String[]{RawContacts._ID, RawContacts.SOURCE_ID, RawContacts.SYNC1, RawContacts.DELETED},
                RawContacts.ACCOUNT_TYPE + " = ? AND " + RawContacts.ACCOUNT_NAME + " = ? AND " + RawContacts.DIRTY + " = 1",
                new String[]{ACCOUNT_TYPE, rekening}, null)) {
            while (cur != null && cur.moveToNext()) {
                Local l = new Local();
                l.row = cur.getLong(0); l.id = cur.getString(1);
                try { l.revision = cur.isNull(2) ? 0 : Long.parseLong(cur.getString(2)); } catch (NumberFormatException e) { l.revision = 0; }
                l.deleted = cur.getInt(3) == 1;
                out.add(l); byRow.put(l.row, l);
            }
        }
        for (Local l : out) {
            if (l.deleted) continue;
            try (Cursor d = cr.query(Data.CONTENT_URI, new String[]{Data.MIMETYPE, Data.DATA1}, Data.RAW_CONTACT_ID + " = ?",
                    new String[]{String.valueOf(l.row)}, Data._ID)) {
                while (d != null && d.moveToNext()) {
                    String mime = d.getString(0), v = d.isNull(1) ? "" : d.getString(1).trim();
                    if (StructuredName.CONTENT_ITEM_TYPE.equals(mime) && l.name.isEmpty()) l.name = v;
                    else if (Email.CONTENT_ITEM_TYPE.equals(mime) && l.email.isEmpty()) l.email = v;
                    else if (Phone.CONTENT_ITEM_TYPE.equals(mime) && l.phone.isEmpty()) l.phone = v;
                }
            }
            if (l.name.isEmpty()) l.name = !l.email.isEmpty() ? l.email : !l.phone.isEmpty() ? l.phone : "";
        }
        return out;
    }

    /**
     * Wijzigingen van de telefoon naar de cloud. Wat de cloud heeft (of beslist weigert) gaat weg op de telefoon; het ophalen
     * zet het terug zoals de cloud het heeft. Is de cloud niet bereikbaar, dan blijft alles staan voor de volgende ronde.
     */
    private static int pushLocal(Context c, CloudApi api, ContentResolver cr, String rekening) throws IOException {
        String problem = null;
        List<Local> changed = dirty(cr, rekening);
        for (Local l : changed) {
            try {
                if (l.id == null) {
                    if (!l.deleted && !l.name.isEmpty()) api.sendJson("POST", "/api/contacts", Json.obj("name", l.name, "email", l.email, "phone", l.phone));
                } else if (l.deleted) {
                    api.sendJson("DELETE", "/api/contacts/" + l.id, null);
                } else if (!l.name.isEmpty()) {
                    api.sendJson("PUT", "/api/contacts/" + l.id, Json.obj("name", l.name, "email", l.email, "phone", l.phone, "revision", l.revision));
                }
            } catch (CloudApi.Refused e) {
                if (!e.definitief()) throw e;
                // Bijvoorbeeld tegelijk in de cloud gewijzigd: de cloud wint, de telefoon volgt weer.
                if (!(l.deleted && e.status == 404)) problem = "Een wijziging op de telefoon kon niet naar je cloud: " + e.getMessage();
            }
            cr.delete(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, l.row), rekening), null, null);
        }
        Prefs.setStr(c, "contacts.error", problem);
        return changed.size();
    }

    /** Wat al onder een ander account op deze telefoon staat (TelefoonContacten), hoeft niet nog eens onder Eigen Cloud: dat is {@code bekend}. */
    private static List<Object> contacten(Context c, CloudApi api) throws IOException {
        List<Object> l = Json.asList(api.getJson(Prefs.flag(c, Prefs.CONTACTS_IN) ? "/api/contacts?toestel=" + TelefoonContacten.toestel(c) : "/api/contacts"));
        if (l == null) throw new IOException("Onverwacht antwoord van /api/contacts");
        return l;
    }

    // ───────── Zelfcontrole: staat aan twee kanten hetzelfde? ─────────

    static Map<String, String> inCloud(Context c, CloudApi api) throws IOException {
        Map<String, String> uit = new HashMap<>();
        for (Object o : contacten(c, api)) {
            Map<String, Object> e = Json.asMap(o);
            if (e != null && e.get("id") != null && !Boolean.TRUE.equals(e.get("bekend"))) uit.put(Json.jsString(e.get("id")), str(e.get("name")) + "\n" + str(e.get("email")) + "\n" + str(e.get("phone")));
        }
        return uit;
    }

    /** Wat er echt in de contacten-app staat, onder het account van deze cloud. */
    static Map<String, String> hier(Context c) {
        ContentResolver cr = c.getContentResolver();
        String[] wie = {ACCOUNT_TYPE, Clouds.rekening(c)};
        Map<Long, String> id = new HashMap<>();
        Map<Long, String[]> velden = new HashMap<>();
        try (Cursor cur = cr.query(RawContacts.CONTENT_URI, new String[]{RawContacts._ID, RawContacts.SOURCE_ID}, RawContacts.ACCOUNT_TYPE + " = ? AND " + RawContacts.ACCOUNT_NAME + " = ? AND " + RawContacts.DELETED + " = 0 AND " + RawContacts.DIRTY + " = 0", wie, null)) {
            while (cur != null && cur.moveToNext()) if (!cur.isNull(1)) { id.put(cur.getLong(0), cur.getString(1)); velden.put(cur.getLong(0), new String[] {"", "", ""}); }
        }
        try (Cursor cur = cr.query(Data.CONTENT_URI, new String[]{Data.RAW_CONTACT_ID, Data.MIMETYPE, Data.DATA1}, RawContacts.ACCOUNT_TYPE + " = ? AND " + RawContacts.ACCOUNT_NAME + " = ?", wie, null)) {
            while (cur != null && cur.moveToNext()) {
                String[] v = velden.get(cur.getLong(0));
                String mime = cur.getString(1);
                int plek = StructuredName.CONTENT_ITEM_TYPE.equals(mime) ? 0 : Email.CONTENT_ITEM_TYPE.equals(mime) ? 1 : Phone.CONTENT_ITEM_TYPE.equals(mime) ? 2 : -1;
                if (v != null && plek >= 0 && !cur.isNull(2)) v[plek] = cur.getString(2).trim();
            }
        }
        Map<String, String> uit = new HashMap<>();
        for (Map.Entry<Long, String> e : id.entrySet()) uit.put(e.getValue(), String.join("\n", velden.get(e.getKey())));
        return uit;
    }

    /** Hoeveel je in de contacten-app wijzigde dat nog niet naar je cloud is. */
    static int wacht(Context c) { return dirty(c.getContentResolver(), Clouds.rekening(c)).size(); }

    static int run(Context c, CloudApi api) throws IOException {
        if (!Prefs.flag(c, Prefs.CONTACTS) || !permitted(c)) return -1;
        if (Clouds.weg(c)) return -1; // intussen losgekoppeld
        ensureAccount(c);
        String rekening = Clouds.rekening(c);
        ContentResolver cr = c.getContentResolver();
        pushLocal(c, api, cr, rekening);
        List<Object> contacts = contacten(c, api);

        // Wat staat er al? cloud-id (SOURCE_ID) → rij, en de inhoud-hash (SYNC2).
        Map<String, Long> have = new HashMap<>();
        Map<String, String> haveHash = new HashMap<>();
        java.util.Set<String> busy = new java.util.HashSet<>(); // net op de telefoon gewijzigd: pas de volgende ronde
        try (Cursor cur = cr.query(asSync(RawContacts.CONTENT_URI, rekening), new String[]{RawContacts._ID, RawContacts.SOURCE_ID, RawContacts.SYNC2, RawContacts.DIRTY},
                RawContacts.ACCOUNT_TYPE + " = ? AND " + RawContacts.ACCOUNT_NAME + " = ?", new String[]{ACCOUNT_TYPE, rekening}, null)) {
            while (cur != null && cur.moveToNext()) {
                if (cur.getInt(3) == 1) { if (!cur.isNull(1)) busy.add(cur.getString(1)); continue; }
                if (cur.isNull(1) || have.containsKey(cur.getString(1))) { cr.delete(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, cur.getLong(0)), rekening), null, null); continue; }
                have.put(cur.getString(1), cur.getLong(0));
                haveHash.put(cur.getString(1), cur.getString(2));
            }
        }

        ArrayList<ContentProviderOperation> batch = new ArrayList<>();
        int zwaar = 0; // bytes aan foto's in deze stapel: Android neemt per keer hoogstens ongeveer 1 MB aan
        try {
            for (Object o : contacts) {
                Map<String, Object> e = Json.asMap(o);
                if (e == null || e.get("id") == null) continue;
                String id = Json.jsString(e.get("id"));
                if (busy.contains(id) || Boolean.TRUE.equals(e.get("bekend"))) continue;
                String name = str(e.get("name")), email = str(e.get("email")), phone = str(e.get("phone"));
                String revision = Json.jsString(e.get("revision"));
                String kaal = Bytes.sha256Hex(Bytes.utf8(Json.stringify(Json.obj("n", name, "e", email, "p", phone, "r", revision)))).substring(0, 16);
                boolean metFoto = Boolean.TRUE.equals(e.get("foto"));
                String hash = metFoto ? kaal + "-foto" : kaal;
                Long existing = have.remove(id);
                if (existing != null && hash.equals(haveHash.get(id))) continue;
                byte[] foto = null;
                if (metFoto) {
                    try { foto = api.contactFoto(id, revision); } catch (CloudApi.NotLoggedIn x) { throw x; } catch (IOException x) { /* de volgende ronde weer */ }
                    if (foto == null) hash = kaal;
                    if (foto == null && existing != null && hash.equals(haveHash.get(id))) continue;
                }
                if (existing != null) batch.add(ContentProviderOperation.newDelete(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, existing), rekening)).build());
                int back = batch.size();
                batch.add(ContentProviderOperation.newInsert(asSync(RawContacts.CONTENT_URI, rekening))
                        .withValue(RawContacts.ACCOUNT_NAME, rekening).withValue(RawContacts.ACCOUNT_TYPE, ACCOUNT_TYPE)
                        .withValue(RawContacts.SOURCE_ID, id).withValue(RawContacts.SYNC1, revision).withValue(RawContacts.SYNC2, hash).build());
                batch.add(ContentProviderOperation.newInsert(asSync(Data.CONTENT_URI, rekening)).withValueBackReference(Data.RAW_CONTACT_ID, back)
                        .withValue(Data.MIMETYPE, StructuredName.CONTENT_ITEM_TYPE).withValue(StructuredName.DISPLAY_NAME, name).build());
                if (!email.isEmpty()) batch.add(ContentProviderOperation.newInsert(asSync(Data.CONTENT_URI, rekening)).withValueBackReference(Data.RAW_CONTACT_ID, back)
                        .withValue(Data.MIMETYPE, Email.CONTENT_ITEM_TYPE).withValue(Email.ADDRESS, email).withValue(Email.TYPE, Email.TYPE_OTHER).build());
                if (!phone.isEmpty()) batch.add(ContentProviderOperation.newInsert(asSync(Data.CONTENT_URI, rekening)).withValueBackReference(Data.RAW_CONTACT_ID, back)
                        .withValue(Data.MIMETYPE, Phone.CONTENT_ITEM_TYPE).withValue(Phone.NUMBER, phone).withValue(Phone.TYPE, Phone.TYPE_MOBILE).build());
                if (foto != null) {
                    batch.add(ContentProviderOperation.newInsert(asSync(Data.CONTENT_URI, rekening)).withValueBackReference(Data.RAW_CONTACT_ID, back)
                            .withValue(Data.MIMETYPE, Photo.CONTENT_ITEM_TYPE).withValue(Photo.PHOTO, foto).build());
                    zwaar += foto.length;
                }
                if (batch.size() >= 300 || zwaar >= 250_000) { cr.applyBatch(ContactsContract.AUTHORITY, batch); batch = new ArrayList<>(); zwaar = 0; }
            }
            for (long gone : have.values()) batch.add(ContentProviderOperation.newDelete(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, gone), rekening)).build());
            if (!batch.isEmpty()) cr.applyBatch(ContactsContract.AUTHORITY, batch);
        } catch (android.os.RemoteException | android.content.OperationApplicationException e) {
            throw new IOException("Contacten bijwerken op de telefoon mislukt: " + e.getMessage(), e);
        }
        Prefs.setNum(c, "contacts.last", System.currentTimeMillis());
        Prefs.setNum(c, "contacts.count", contacts.size());
        return contacts.size();
    }

    private static String str(Object o) { return o == null ? "" : Json.jsString(o).trim(); }
}
