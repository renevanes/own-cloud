package nl.eigencloud.app;

import android.annotation.SuppressLint;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.provider.ContactsContract.CommonDataKinds.Email;
import android.provider.ContactsContract.CommonDataKinds.Event;
import android.provider.ContactsContract.CommonDataKinds.GroupMembership;
import android.provider.ContactsContract.CommonDataKinds.Note;
import android.provider.ContactsContract.CommonDataKinds.Organization;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.ContactsContract.CommonDataKinds.Photo;
import android.provider.ContactsContract.CommonDataKinds.StructuredName;
import android.provider.ContactsContract.CommonDataKinds.StructuredPostal;
import android.provider.ContactsContract.Data;
import android.provider.ContactsContract.Groups;
import android.provider.ContactsContract.RawContacts;
import android.provider.Settings;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import nl.eigencloud.app.ContactRegels.Kaart;
import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Haalt contacten op uit de accounts op de telefoon die je kiest (Google, de telefoon zelf, Samsung …) en zet ze in je cloud. Eén kant op:
 * aan die accounts verandert de app nooit iets. De andere kant, je cloud in de contacten-app, is {@link ContactsSync}.
 *
 * Elk kwartier kijkt de app of er op de telefoon iets veranderde. Zo ja, dan vraagt hij de cloud wat die al heeft en stuurt alleen wat
 * nieuw of anders is. Wat er dan mee gebeurt (geen dubbele, jouw wijzigingen blijven staan) beslist de cloud: src/contacten/bijhouden.ts.
 */
final class TelefoonContacten {
    private TelefoonContacten() {}

    private static final String KEUZE = "contactsIn.keuze", MERK = "contactsIn.merk", VOL = "contactsIn.vol";
    /** Ook als er niets lijkt te zijn veranderd: een nieuwe naam voor een groep zie je niet aan het contact zelf. */
    private static final long DAG = 24 * 3600_000L;
    private static final int STAPEL = 100, STAPEL_BYTES = 1_500_000, FOTO = 360, MAX_FOTO = 190_000;

    static boolean permitted(Context c) { return c.checkSelfPermission("android.permission.READ_CONTACTS") == PackageManager.PERMISSION_GRANTED; }

    /** Hoe de cloud deze telefoon uit elkaar houdt van je andere. Elke cloud krijgt een ander nummer, en het zegt niets over het toestel. */
    @SuppressLint("HardwareIds")
    static String toestel(Context c) {
        String id = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ANDROID_ID);
        return Bytes.sha256Hex(Bytes.utf8("eigencloud|" + id + "|" + Prefs.cloudUrl(c))).substring(0, 16);
    }

    // ───────── Welke accounts ─────────

    private static final class Rij { long id; long versie; String bron, type, naam, rekening; }

    /** Alle contacten per account, zonder die van Eigen Cloud zelf en zonder de kopieën van bijvoorbeeld WhatsApp. */
    private static List<Rij> rijen(ContentResolver cr) throws IOException {
        List<Rij> uit = new ArrayList<>();
        try (Cursor cur = cr.query(RawContacts.CONTENT_URI, new String[]{RawContacts._ID, RawContacts.VERSION, RawContacts.SOURCE_ID, RawContacts.ACCOUNT_TYPE, RawContacts.ACCOUNT_NAME},
                RawContacts.DELETED + " = 0 AND " + RawContacts.DATA_SET + " IS NULL", null, RawContacts._ID)) {
            // Geen antwoord is iets anders dan geen contacten: dan mag er niets als "weg" gelden.
            if (cur == null) throw new IOException("Je telefoon gaf de contacten niet. De app probeert het straks weer.");
            while (cur.moveToNext()) {
                Rij r = new Rij();
                r.type = cur.getString(3); r.naam = cur.getString(4);
                if (ContactsSync.ACCOUNT_TYPE.equals(r.type) || ContactRegels.kopie(r.type)) continue;
                r.id = cur.getLong(0); r.versie = cur.getLong(1); r.bron = cur.getString(2);
                r.rekening = ContactRegels.rekening(r.type, r.naam);
                uit.add(r);
            }
        }
        return uit;
    }

    /** Wat je koos: account → de omgeving waar nieuwe contacten komen (0 = je vaste). null zolang je nog niets koos. */
    private static Map<String, Long> keuze(Context c) {
        Map<String, Object> m = lees(c);
        List<Object> aan = m == null ? null : Json.listAt(m, "aan");
        if (aan == null) return null;
        Map<String, Long> uit = new LinkedHashMap<>();
        for (Object o : aan) {
            String s = Json.str(o, "sleutel");
            Number omgeving = Json.num(o, "omgeving");
            if (s != null) uit.put(s, omgeving == null ? 0L : omgeving.longValue());
        }
        return uit;
    }

    static boolean gekozen(Context c) { return keuze(c) != null; }

    private static Map<String, Object> lees(Context c) {
        String s = Prefs.str(c, KEUZE);
        try { return s == null ? null : Json.parseObject(s); } catch (IllegalArgumentException e) { return null; }
    }

    private static boolean wissen(Context c) { Map<String, Object> m = lees(c); return m != null && Boolean.TRUE.equals(m.get("wissen")); }

    /** {@code {"aan":[{"sleutel":"com.google|naam@gmail.com","omgeving":3}],"wissen":false}}, van het scherm. Daarna kijkt de app alles opnieuw na. */
    static void kies(Context c, String json) {
        Map<String, Object> m = Json.parseObject(json);
        if (Json.listAt(m, "aan") == null) return;
        Prefs.setStr(c, KEUZE, Json.stringify(m));
        Prefs.setStr(c, MERK, null);
        Prefs.setStr(c, "contactsIn.error", null);
    }

    /** Voor het scherm: de stand, en alle accounts op deze telefoon met hoeveel contacten erin staan. */
    static Map<String, Object> scherm(Context c) {
        List<Object> lijst = new ArrayList<>();
        Map<String, Object> uit = Json.obj("permitted", permitted(c), "gekozen", gekozen(c), "wissen", wissen(c), "toestel", toestel(c), "rekeningen", lijst);
        if (!permitted(c)) return uit;
        Map<String, Long> keuze = keuze(c);
        Map<String, Rij> eerste = new LinkedHashMap<>();
        Map<String, Integer> aantal = new HashMap<>();
        try {
            for (Rij r : rijen(c.getContentResolver())) { eerste.putIfAbsent(r.rekening, r); aantal.merge(r.rekening, 1, Integer::sum); }
        } catch (IOException | RuntimeException e) {
            uit.put("error", e.getMessage());
        }
        for (Map.Entry<String, Rij> e : eerste.entrySet()) {
            Rij r = e.getValue();
            String soort = ContactRegels.soort(r.type);
            Long omgeving = keuze == null ? null : keuze.get(e.getKey());
            lijst.add(Json.obj("sleutel", e.getKey(), "soort", soort, "naam", r.naam == null ? "" : r.naam, "aantal", aantal.get(e.getKey()),
                    "aan", keuze == null ? ContactRegels.vooraf(soort) : omgeving != null, "omgeving", omgeving == null ? 0L : omgeving));
        }
        return uit;
    }

    // ───────── Een ronde ─────────

    static void run(Context c, CloudApi api) throws IOException {
        Map<String, Long> keuze = keuze(c);
        if (!Prefs.flag(c, Prefs.CONTACTS_IN) || keuze == null || Clouds.weg(c)) return;
        if (!permitted(c)) throw new IOException("De app mag je contacten niet meer lezen. Zet deze keuze uit en weer aan.");
        ContentResolver cr = c.getContentResolver();
        Map<String, List<Rij>> per = new LinkedHashMap<>();
        for (String s : keuze.keySet()) per.put(s, new ArrayList<>());
        StringBuilder m = new StringBuilder(Json.stringify(lees(c)));
        int aantal = 0;
        for (Rij r : rijen(cr)) {
            List<Rij> l = per.get(r.rekening);
            if (l == null) continue;
            l.add(r); aantal++;
            m.append('|').append(r.id).append('.').append(r.versie).append('.').append(r.bron);
        }
        String merk = Bytes.sha256Hex(Bytes.utf8(m.toString()));
        long nu = System.currentTimeMillis();
        if (merk.equals(Prefs.str(c, MERK)) && nu - Prefs.num(c, VOL) < DAG) { klaar(c, nu, aantal); return; }

        String pad = "/api/contacts/telefoon/" + toestel(c);
        Object er = api.getOrNull(pad);
        if (er == null) throw new IOException("Je cloud kan dit nog niet. Het begint vanzelf zodra je cloud is bijgewerkt.");
        Map<Long, String> groepen = groepen(cr);
        List<Object> staat = new ArrayList<>();
        for (Map.Entry<String, List<Rij>> e : per.entrySet()) {
            Map<String, Object> bekend = Json.map(er, "stand", e.getKey());
            staat.add(Json.obj("rekening", e.getKey(), "sleutels", stuur(cr, api, pad, e.getKey(), keuze.get(e.getKey()), e.getValue(), bekend == null ? Json.obj() : bekend, groepen)));
        }
        // Pas als alles over is: wat hier niet bij staat, geldt als weg op de telefoon.
        Object uit = api.sendJson("POST", pad + "/klaar", Json.obj("rekeningen", staat, "wissen", wissen(c)));
        Number hierWeg = Json.num(uit, "hierWeg");
        Prefs.setNum(c, "contactsIn.hierWeg", hierWeg == null ? 0 : hierWeg.longValue());
        Prefs.setStr(c, MERK, merk);
        Prefs.setNum(c, VOL, nu);
        klaar(c, nu, aantal);
    }

    private static void klaar(Context c, long nu, int aantal) {
        Prefs.setNum(c, "contactsIn.last", nu);
        Prefs.setNum(c, "contactsIn.count", aantal);
        Prefs.setStr(c, "contactsIn.error", null);
    }

    /** De keuze gaat uit: de cloud weet dan dat deze telefoon niet meer meedoet. Wat er al in je cloud staat, blijft daar. */
    static void uit(Context c) {
        Prefs.setStr(c, MERK, null);
        Prefs.setStr(c, "contactsIn.error", null);
        CloudApi api = CloudApi.fromApp(c);
        if (api == null) return;
        try {
            api.sendJson("POST", "/api/contacts/telefoon/" + toestel(c) + "/klaar", Json.obj("rekeningen", Json.list(), "wissen", false));
        } catch (IOException | RuntimeException e) {
            // geen verbinding: zonder deze keuze vraagt de app er ook niet meer naar
        }
    }

    /** Eén account: stuurt wat nieuw of anders is en geeft de nummers van alles wat er staat. */
    private static List<Object> stuur(ContentResolver cr, CloudApi api, String pad, String rekening, Long omgeving, List<Rij> rijen, Map<String, Object> bekend, Map<Long, String> groepen) throws IOException {
        List<Object> sleutels = new ArrayList<>(), stapel = new ArrayList<>();
        int zwaar = 0;
        for (int i = 0; i < rijen.size(); i += STAPEL) {
            for (Kaart k : kaarten(cr, rijen.subList(i, Math.min(rijen.size(), i + STAPEL)), groepen)) {
                if (k.heet().isEmpty()) continue;
                sleutels.add(k.sleutel);
                if (k.hash().equals(bekend.get(k.sleutel))) continue;
                String eerder = "r:" + k.rij, foto = k.fotoMerk.isEmpty() ? null : foto(cr, k);
                stapel.add(k.voorCloud(!eerder.equals(k.sleutel) && bekend.containsKey(eerder) ? eerder : null, foto));
                zwaar += foto == null ? 0 : foto.length();
                if (stapel.size() >= STAPEL || zwaar >= STAPEL_BYTES) { verstuur(api, pad, rekening, omgeving, stapel); stapel = new ArrayList<>(); zwaar = 0; }
            }
        }
        if (!stapel.isEmpty()) verstuur(api, pad, rekening, omgeving, stapel);
        return sleutels;
    }

    /** Weigert de cloud een stapel, dan gaat hij in tweeën: zo houdt één raar contact de rest niet tegen. */
    private static void verstuur(CloudApi api, String pad, String rekening, Long omgeving, List<Object> stapel) throws IOException {
        Map<String, Object> body = Json.obj("rekening", rekening, "contacten", stapel);
        if (omgeving != null && omgeving > 0) body.put("omgeving", omgeving);
        try {
            api.sendJson("POST", pad, body);
        } catch (CloudApi.Refused e) {
            if (e.status != 400 && e.status != 413) throw e;
            if (stapel.size() == 1) return;
            int half = stapel.size() / 2;
            verstuur(api, pad, rekening, omgeving, new ArrayList<>(stapel.subList(0, half)));
            verstuur(api, pad, rekening, omgeving, new ArrayList<>(stapel.subList(half, stapel.size())));
        }
    }

    // ───────── Lezen ─────────

    /** Je eigen groepen (Familie, Sportclub). "Mijn contacten" en de favorieten maakt Android er zelf bij; die slaan we over. */
    private static Map<Long, String> groepen(ContentResolver cr) {
        Map<Long, String> uit = new HashMap<>();
        try (Cursor cur = cr.query(Groups.CONTENT_URI, new String[]{Groups._ID, Groups.TITLE}, Groups.DELETED + " = 0 AND " + Groups.AUTO_ADD + " = 0 AND " + Groups.FAVORITES + " = 0 AND ("
                + Groups.SYSTEM_ID + " IS NULL OR " + Groups.SYSTEM_ID + " <> 'Contacts')", null, null)) {
            while (cur != null && cur.moveToNext()) if (!cur.isNull(1)) uit.put(cur.getLong(0), cur.getString(1).replaceFirst("^System Group: ", ""));
        }
        return uit;
    }

    private static List<Kaart> kaarten(ContentResolver cr, List<Rij> rijen, Map<Long, String> groepen) throws IOException {
        Map<Long, Kaart> per = new LinkedHashMap<>();
        StringBuilder in = new StringBuilder();
        for (Rij r : rijen) { per.put(r.id, new Kaart(r.id, r.bron)); in.append(in.length() == 0 ? "" : ",").append(r.id); }
        // Het nummer dat je als standaard koos komt eerst; verder in de volgorde van het contact.
        try (Cursor d = cr.query(Data.CONTENT_URI, new String[]{Data.RAW_CONTACT_ID, Data.MIMETYPE, Data.DATA1, Data.DATA2, Data.DATA4, Data.DATA5, Data.DATA7, Data.DATA8, Data.DATA9, Data.DATA10, Data.DATA15},
                Data.RAW_CONTACT_ID + " IN (" + in + ")", null, Data.IS_SUPER_PRIMARY + " DESC, " + Data.IS_PRIMARY + " DESC, " + Data._ID)) {
            if (d == null) throw new IOException("Je telefoon gaf de contacten niet. De app probeert het straks weer.");
            while (d.moveToNext()) {
                Kaart k = per.get(d.getLong(0));
                String mime = d.getString(1);
                if (k == null || mime == null) continue;
                switch (mime) {
                    case StructuredName.CONTENT_ITEM_TYPE: if (k.naam.isEmpty()) k.naam = tekst(d, 2); break;
                    case Email.CONTENT_ITEM_TYPE: k.mail(tekst(d, 2), getal(d, 3)); break;
                    case Phone.CONTENT_ITEM_TYPE: k.nummer(tekst(d, 2), getal(d, 3)); break;
                    case Organization.CONTENT_ITEM_TYPE: if (k.bedrijf.isEmpty()) k.bedrijf = tekst(d, 2); break;
                    case Note.CONTENT_ITEM_TYPE: if (k.notitie.isEmpty()) k.notitie = tekst(d, 2); break;
                    case Event.CONTENT_ITEM_TYPE: if (getal(d, 3) == Event.TYPE_BIRTHDAY) k.verjaardag(tekst(d, 2)); break;
                    // straat, postbus, plaats, regio, postcode, land
                    case StructuredPostal.CONTENT_ITEM_TYPE: k.adres(tekst(d, 4), tekst(d, 5), tekst(d, 6), tekst(d, 7), tekst(d, 8), tekst(d, 9), tekst(d, 2), getal(d, 3)); break;
                    case GroupMembership.CONTENT_ITEM_TYPE: k.groep(groepen.get(d.getLong(2))); break;
                    case Photo.CONTENT_ITEM_TYPE: if (!d.isNull(10)) k.fotoMerk = Bytes.sha256Hex(d.getBlob(10)).substring(0, 16); break;
                    default: break;
                }
            }
        }
        return new ArrayList<>(per.values());
    }

    private static String tekst(Cursor c, int i) { return c.isNull(i) ? "" : c.getString(i); }

    private static int getal(Cursor c, int i) { return c.isNull(i) ? 0 : c.getInt(i); }

    /** De foto in base64, klein gemaakt zoals het scherm dat ook doet. null als hij niet te lezen is: het contact zelf gaat dan gewoon mee. */
    private static String foto(ContentResolver cr, Kaart k) {
        try {
            Bitmap b = plaatje(cr, Uri.withAppendedPath(ContentUris.withAppendedId(RawContacts.CONTENT_URI, k.rij), RawContacts.DisplayPhoto.CONTENT_DIRECTORY));
            if (b == null) b = klein(cr, k.rij);
            if (b == null) return null;
            float schaal = Math.min(1f, FOTO / (float) Math.max(b.getWidth(), b.getHeight()));
            if (schaal < 1f) b = Bitmap.createScaledBitmap(b, Math.max(1, Math.round(b.getWidth() * schaal)), Math.max(1, Math.round(b.getHeight() * schaal)), true);
            for (int kwaliteit = 85; kwaliteit >= 40; kwaliteit -= 15) {
                ByteArrayOutputStream uit = new ByteArrayOutputStream();
                b.compress(Bitmap.CompressFormat.JPEG, kwaliteit, uit);
                String s = Bytes.base64(uit.toByteArray());
                if (s.length() <= MAX_FOTO) return s;
            }
        } catch (RuntimeException | OutOfMemoryError e) {
            // een kapotte foto
        }
        return null;
    }

    /** De grote versie van de foto; die is er niet altijd. */
    private static Bitmap plaatje(ContentResolver cr, Uri u) {
        try (InputStream in = cr.openInputStream(u)) {
            byte[] data = in == null ? null : Bytes.readAll(in);
            if (data == null || data.length == 0) return null;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, o);
            o.inSampleSize = Math.max(1, Integer.highestOneBit(Math.max(1, Math.min(o.outWidth, o.outHeight) / FOTO)));
            o.inJustDecodeBounds = false;
            return BitmapFactory.decodeByteArray(data, 0, data.length, o);
        } catch (IOException e) {
            return null;
        }
    }

    private static Bitmap klein(ContentResolver cr, long rij) {
        try (Cursor d = cr.query(Data.CONTENT_URI, new String[]{Photo.PHOTO}, Data.RAW_CONTACT_ID + " = ? AND " + Data.MIMETYPE + " = ?", new String[]{String.valueOf(rij), Photo.CONTENT_ITEM_TYPE}, null)) {
            if (d == null || !d.moveToFirst() || d.isNull(0)) return null;
            byte[] b = d.getBlob(0);
            return BitmapFactory.decodeByteArray(b, 0, b.length);
        }
    }
}
