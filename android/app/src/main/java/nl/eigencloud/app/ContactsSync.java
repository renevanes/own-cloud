package nl.eigencloud.app;

import android.accounts.Account;
import android.accounts.AccountManager;
import android.content.ContentProviderOperation;
import android.content.ContentProviderResult;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.OperationApplicationException;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.RemoteException;
import android.provider.ContactsContract;
import android.provider.ContactsContract.CommonDataKinds.Photo;
import android.provider.ContactsContract.Data;
import android.provider.ContactsContract.RawContacts;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import nl.eigencloud.app.ContactSamen.Plan;
import nl.eigencloud.app.ContactSamen.Rij;
import nl.eigencloud.app.ContactSamen.Stap;
import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Zet je cloud-contacten in de contacten-app van de telefoon, in twee richtingen, onder een eigen account
 * "Eigen Cloud" (Instellingen → Accounts). Wat je in de contacten-app bij dat account maakt, wijzigt of verwijdert,
 * gaat bij de volgende ronde naar je cloud; daarna komt van de cloud wat er daar anders is. Wat er dan meegaat, en wat alleen op de
 * telefoon blijft, beslist {@link ContactSamen}.
 *
 * Een contact wordt bijgewerkt en niet gewist en opnieuw gemaakt: zo blijft staan wat je cloud niet kent, ook dat het een favoriet is.
 * Bij elk contact onthoudt Android voor ons: SYNC1 de versie in de cloud, SYNC2 een vingerafdruk van wat de cloud stuurde, SYNC3 welke soorten
 * gegevens alleen op de telefoon staan en SYNC4 de basis: wat er de vorige keer aan twee kanten stond. Zonder SYNC4 is het gemaakt door een app
 * van voor 30-12-2026, die alleen het eerste mailadres en nummer op de telefoon zette.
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

    /** Voor één gegeven, waarvan het nummer al zegt bij welk account het hoort. */
    private static Uri gegeven(long id) { return Data.CONTENT_URI.buildUpon().appendPath(String.valueOf(id)).appendQueryParameter(ContactsContract.CALLER_IS_SYNCADAPTER, "true").build(); }

    /** Maakt het account (eenmalig). Synchroniseren doet de app zelf, niet Android. */
    static void ensureAccount(Context c) {
        AccountManager am = AccountManager.get(c);
        Account a = account(c);
        if (!Arrays.asList(am.getAccountsByType(ACCOUNT_TYPE)).contains(a)) am.addAccountExplicitly(a, null, (Bundle) null);
        ContentResolver.setIsSyncable(a, ContactsContract.AUTHORITY, 1);
        ContentResolver.setSyncAutomatically(a, ContactsContract.AUTHORITY, false);
    }

    /** Contacten van de telefoon weghalen (als je de koppeling uitzet): het account gaat weg, met zijn contacten. */
    static void remove(Context c, String rekening) {
        Prefs.setStr(c, "contacts.let", null);
        AccountManager.get(c).removeAccountExplicitly(new Account(rekening, ACCOUNT_TYPE));
    }

    // ───────── Wat er op de telefoon staat ─────────

    /** Een contact onder dit account. {@code mag}: de wijziging op de telefoon is verwerkt, dus de stand van de cloud mag erin. */
    private static final class Local { long row, versie, gelezen; String id, revision, hash, hier, basis; boolean gewijzigd, deleted, weg, mag; }

    private static final class Inhoud { long versie; String foto = ""; final List<Rij> rijen = new ArrayList<>(); }

    private static final String[] KOLOMMEN = {Data.RAW_CONTACT_ID, Data._ID, Data.MIMETYPE, Data.DATA1, Data.DATA2, Data.DATA3, Data.DATA4, Data.DATA5, Data.DATA6, Data.DATA7, Data.DATA8, Data.DATA9, Data.DATA10};

    private static List<Local> alle(ContentResolver cr, String rekening) throws IOException {
        List<Local> out = new ArrayList<>();
        try (Cursor cur = cr.query(asSync(RawContacts.CONTENT_URI, rekening), new String[]{RawContacts._ID, RawContacts.SOURCE_ID, RawContacts.SYNC1, RawContacts.SYNC2, RawContacts.SYNC3, RawContacts.SYNC4, RawContacts.DIRTY, RawContacts.DELETED, RawContacts.VERSION},
                RawContacts.ACCOUNT_TYPE + " = ? AND " + RawContacts.ACCOUNT_NAME + " = ?", new String[]{ACCOUNT_TYPE, rekening}, RawContacts._ID)) {
            if (cur == null) throw new IOException("Je telefoon gaf de contacten niet. De app probeert het straks weer.");
            while (cur.moveToNext()) {
                Local l = new Local();
                l.row = cur.getLong(0); l.id = cur.getString(1); l.revision = cur.getString(2);
                l.hash = cur.isNull(3) ? "" : cur.getString(3); l.hier = cur.isNull(4) ? "" : cur.getString(4); l.basis = cur.getString(5);
                l.deleted = cur.getInt(7) == 1; l.versie = cur.getLong(8);
                l.gewijzigd = cur.getInt(6) == 1 || l.id == null;
                out.add(l);
            }
        }
        return out;
    }

    private static Rij rij(Cursor d) {
        String[] data = new String[10];
        for (int i = 0; i < 10; i++) data[i] = d.getType(i + 3) == Cursor.FIELD_TYPE_BLOB ? null : d.getString(i + 3);
        return new Rij(d.getLong(1), d.getString(2), data);
    }

    /** Eerst het versienummer, dan de rest: verandert er tijdens het lezen iets, dan klopt het nummer straks niet meer ({@link #pasToe}). */
    private static Inhoud lees(ContentResolver cr, long row) throws IOException {
        Inhoud in = new Inhoud();
        try (Cursor v = cr.query(ContentUris.withAppendedId(RawContacts.CONTENT_URI, row), new String[]{RawContacts.VERSION}, null, null, null)) {
            if (v == null || !v.moveToFirst()) throw new IOException("Je telefoon gaf de contacten niet. De app probeert het straks weer.");
            in.versie = v.getLong(0);
        }
        String[] kolommen = Arrays.copyOf(KOLOMMEN, KOLOMMEN.length + 1);
        kolommen[KOLOMMEN.length] = Data.DATA15;
        try (Cursor d = cr.query(Data.CONTENT_URI, kolommen, Data.RAW_CONTACT_ID + " = ?", new String[]{String.valueOf(row)}, Data.IS_SUPER_PRIMARY + " DESC, " + Data.IS_PRIMARY + " DESC, " + Data._ID)) {
            if (d == null) throw new IOException("Je telefoon gaf de contacten niet. De app probeert het straks weer.");
            while (d.moveToNext()) {
                if (!Photo.CONTENT_ITEM_TYPE.equals(d.getString(2))) { in.rijen.add(rij(d)); continue; }
                if (d.isNull(KOLOMMEN.length)) continue;
                in.foto = merk(d.getBlob(KOLOMMEN.length));
                in.rijen.add(new Rij(d.getLong(1), ContactSamen.FOTO));
            }
        }
        return in;
    }

    private static String merk(byte[] foto) { return foto == null || foto.length == 0 ? "" : Bytes.sha256Hex(foto).substring(0, 16); }

    /** Wat er de vorige keer aan twee kanten stond. {@code daar} is het contact in de cloud, of null. */
    private static Map<String, Object> basis(Local l, Inhoud in, Map<String, Object> daar) {
        if (l.basis != null) {
            Map<String, Object> b = Json.parseObject(l.basis);
            // De app stopte net na het neerzetten van een foto, en jij wijzigde sindsdien niets: dan is dit die foto.
            if (!l.gewijzigd && foto(b, "hier").equals("?")) b.put("foto", Json.obj("cloud", foto(b, "cloud"), "hier", in.foto));
            return b;
        }
        Map<String, Object> b = ContactSamen.leeg();
        if (!l.gewijzigd) { // van voor deze versie, en niet aangeraakt: alles wat er staat kwam uit de cloud
            b = ContactSamen.vanTelefoon(in.rijen, b);
            b.put("foto", Json.obj("cloud", "", "hier", in.foto));
        } else {
            if (daar != null && str(daar.get("revision")).equals(l.revision)) {
                b.put("naam", str(daar.get("name")));
                if (!str(daar.get("email")).isEmpty()) b.put("emails", Json.list(Json.obj("waarde", str(daar.get("email")), "soort", "")));
                if (!str(daar.get("phone")).isEmpty()) b.put("phones", Json.list(Json.obj("waarde", str(daar.get("phone")), "soort", "cell")));
            }
            b.put("foto", Json.obj("cloud", "", "hier", l.hash.endsWith("-foto") ? "?" : ""));
        }
        return b;
    }

    private static String foto(Map<String, Object> basis, String kant) { String s = Json.str(basis, "foto", kant); return s == null ? "" : s; }

    // ───────── Van de telefoon naar de cloud ─────────

    /**
     * Wat er op de telefoon veranderde gaat naar de cloud. Kan dat niet, dan blijft het op de telefoon staan voor de volgende ronde, en zegt de
     * app waarom. Geeft true als er in de cloud iets veranderde.
     */
    private static boolean naarCloud(Context c, CloudApi api, ContentResolver cr, String rekening, List<Local> lokaal, Map<String, Map<String, Object>> cloud) throws IOException {
        String problem = null;
        boolean gestuurd = false;
        for (Local l : lokaal) {
            if (!l.gewijzigd && !ContactSamen.probeerWeer(l.hier)) continue;
            Map<String, Object> daar = l.id == null ? null : cloud.get(l.id);
            try {
                if (l.deleted) {
                    try {
                        if (daar != null) { api.sendJson("DELETE", "/api/contacts/" + l.id, null); gestuurd = true; }
                    } catch (CloudApi.Refused e) { // bijvoorbeeld een gedeeld adresboek dat je alleen mag bekijken: dan komt het contact terug
                        if (!e.definitief()) throw e;
                        if (e.status != 404) problem = "Een contact dat je op de telefoon verwijderde, staat nog in je cloud: " + e.getMessage();
                    }
                    cr.delete(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, l.row), rekening), null, null);
                    l.weg = true;
                } else if (daar != null && Boolean.TRUE.equals(daar.get("kijken"))) l.mag = true;
                else if (l.id == null || daar != null || l.gewijzigd) gestuurd |= stuur(c, api, cr, rekening, l, daar);
            } catch (CloudApi.Refused e) {
                if (!e.definitief()) throw e;
                // Net op dit moment ook in de cloud gewijzigd of verwijderd: de volgende ronde weet dat, en voegt het samen.
                if (e.status != 409 && e.status != 404) problem = "Een contact kon niet naar je cloud. Het blijft op je telefoon staan: " + e.getMessage();
            }
        }
        Prefs.setStr(c, "contacts.error", problem);
        return gestuurd;
    }

    private static boolean stuur(Context c, CloudApi api, ContentResolver cr, String rekening, Local l, Map<String, Object> daar) throws IOException {
        Inhoud in = lees(cr, l.row);
        l.gelezen = in.versie;
        Map<String, Object> basis = ContactSamen.echteBasis(basis(l, in, daar)), telefoon = ContactSamen.vanTelefoon(in.rijen, basis);
        String naam = ContactSamen.heet(telefoon, in.rijen, Taal.t(c, "Zonder naam"));
        if (naam.isEmpty() && l.id == null) { // niets ingevuld
            cr.delete(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, l.row), rekening), null, null);
            l.weg = true;
            return false;
        }
        if (daar == null && l.id != null) { // in de cloud verwijderd. Wijzigde je er hier nog iets aan, dan komt het terug.
            l.gelezen = 0;
            if (l.basis != null && ContactSamen.gelijk(basis, telefoon) && in.foto.equals(foto(basis, "hier"))) { l.mag = true; return false; }
            basis = ContactSamen.leeg();
        }
        Map<String, Object> was = daar == null ? ContactSamen.leeg() : ContactSamen.vanCloud(daar);
        Set<String> opgelost = new HashSet<>();
        Map<String, Object> nieuw = ContactSamen.samen(basis, telefoon, was, opgelost, (s) -> Taal.t(c, s));
        if (str(nieuw.get("naam")).isEmpty()) nieuw.put("naam", naam.isEmpty() ? was.get("naam") : naam);
        boolean details = daar == null || daar.containsKey("details");
        if (!details) { nieuw = ContactSamen.alleenEerste(nieuw); opgelost.clear(); }

        boolean metFoto = false;
        String foto = null;
        long vandaag = System.currentTimeMillis() / 86_400_000L;
        Number geprobeerd = Json.num(basis, "geprobeerd");
        boolean fotoNu = l.gewijzigd || geprobeerd == null || geprobeerd.longValue() != vandaag; // een geweigerde foto één keer per dag
        if (fotoNu && !in.foto.equals(foto(basis, "hier")) && fotoVrij(api, l, daar, basis)) {
            if (!in.foto.isEmpty()) foto = TelefoonContacten.foto(cr, l.row);
            metFoto = foto != null || in.foto.isEmpty() && daar != null && Boolean.TRUE.equals(daar.get("foto"));
        }
        String afdruk = Bytes.sha256Hex(Bytes.utf8(Json.stringify(nieuw))).substring(0, 16);
        // Nam de cloud dit al eens aan zonder het terug te geven, dan helpt nog een keer sturen niet.
        boolean niets = daar != null && (ContactSamen.gelijk(was, nieuw) || !l.gewijzigd && afdruk.equals(Json.str(basis, "gestuurd")));
        l.mag = l.gewijzigd || !opgelost.isEmpty();
        if (niets && !metFoto) { l.basis = metOpgelost(basis, telefoon, opgelost); return false; }

        l.mag = false;
        Map<String, Object> kort = Json.obj("name", nieuw.get("naam"));
        if (daar != null) kort.put("revision", daar.get("revision"));
        Map<String, Object> vol = new LinkedHashMap<>(kort), oud = new LinkedHashMap<>(kort);
        vol.put("details", ContactSamen.verschil(was, nieuw));
        oud.put("email", ContactSamen.eerste(nieuw, "emails"));
        oud.put("phone", ContactSamen.eerste(nieuw, "phones"));
        // Een oudere cloud weigert een verzoek met iets erin dat hij niet kent. Dan gaat het zonder dat, en blijft dat op de telefoon staan.
        List<Map<String, Object>> pogingen = new ArrayList<>();
        if (metFoto) { Map<String, Object> f = new LinkedHashMap<>(details ? vol : oud); f.put("foto", foto); pogingen.add(f); }
        if (details && !niets) pogingen.add(vol);
        if (!niets && (daar == null || !str(daar.get("name")).equals(str(oud.get("name"))) || !str(daar.get("email")).equals(str(oud.get("email"))) || !str(daar.get("phone")).equals(str(oud.get("phone"))))) pogingen.add(oud);
        Object uit = null;
        Map<String, Object> gelukt = null;
        CloudApi.Refused nee = null;
        for (Map<String, Object> poging : pogingen) {
            try {
                uit = api.sendJson(daar == null ? "POST" : "PUT", daar == null ? "/api/contacts" : "/api/contacts/" + l.id, poging);
                gelukt = poging;
                break;
            } catch (CloudApi.Refused e) {
                if (e.status != 400 && e.status != 413) throw e;
                nee = e;
            }
        }
        l.mag = true;
        if (metFoto && (gelukt == null || !gelukt.containsKey("foto"))) { metFoto = false; basis.put("geprobeerd", vandaag); }
        if (gelukt == null) {
            if (daar == null) throw nee;
            l.basis = Json.stringify(basis);
            return false;
        }
        if (gelukt == oud) opgelost.clear(); else basis.put("gestuurd", afdruk);
        if (metFoto) { basis.put("foto", Json.obj("cloud", foto == null ? "" : merk(java.util.Base64.getDecoder().decode(foto)), "hier", in.foto)); basis.remove("geprobeerd"); }
        // Meteen vastleggen: valt de verbinding nu weg, dan maakt de volgende ronde het contact niet nog een keer, en is de foto niet ineens van een ander.
        if (daar == null || metFoto) {
            ContentValues v = new ContentValues();
            if (daar == null) {
                l.id = Json.str(uit, "id");
                if (l.id == null) throw new IOException("Onverwacht antwoord van /api/contacts");
                v.put(RawContacts.SOURCE_ID, l.id);
            }
            v.put(RawContacts.SYNC4, Json.stringify(basis));
            cr.update(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, l.row), rekening), v, null, null);
            l.gelezen = 0;
        }
        l.basis = metOpgelost(basis, telefoon, opgelost);
        return true;
    }

    /** Wat er op de telefoon stond en nu in de notitie staat, telt als bekend: dan mag daar de waarde van de cloud komen. */
    private static String metOpgelost(Map<String, Object> basis, Map<String, Object> telefoon, Set<String> opgelost) {
        for (String veld : opgelost) basis.put(veld, telefoon.get(veld));
        return Json.stringify(basis);
    }

    /** Is de foto in de cloud nog dezelfde als de vorige keer? Anders zou die van de telefoon een nieuwe foto overschrijven; dan houdt elke kant de zijne. */
    private static boolean fotoVrij(CloudApi api, Local l, Map<String, Object> daar, Map<String, Object> basis) throws IOException {
        if (daar == null || !Boolean.TRUE.equals(daar.get("foto"))) return true;
        if (str(daar.get("revision")).equals(l.revision)) {
            if (!l.gewijzigd) return false; // stond al naast een andere foto in de cloud, en er veranderde niets
            if (!Arrays.asList(l.hier.split(",")).contains("foto")) return true;
        }
        return merk(api.contactFoto(l.id, str(daar.get("revision")))).equals(foto(basis, "cloud"));
    }

    // ───────── Van de cloud naar de telefoon ─────────

    /** Wat al onder een ander account op deze telefoon staat (TelefoonContacten), hoeft niet nog eens onder Eigen Cloud: dat is {@code bekend}. */
    private static List<Object> contacten(Context c, CloudApi api) throws IOException {
        // alles=1: deze app laat alles van een contact zien. Dan is een contact pas bekend als alles daar ook staat.
        List<Object> l = Json.asList(api.getJson(Prefs.flag(c, Prefs.CONTACTS_IN) ? "/api/contacts?alles=1&toestel=" + TelefoonContacten.toestel(c) : "/api/contacts"));
        if (l == null) throw new IOException("Onverwacht antwoord van /api/contacts");
        return l;
    }

    private static Map<String, Map<String, Object>> opId(List<Object> contacten) {
        Map<String, Map<String, Object>> uit = new LinkedHashMap<>();
        for (Object o : contacten) {
            Map<String, Object> e = Json.asMap(o);
            if (e != null && e.get("id") != null) uit.put(Json.jsString(e.get("id")), e);
        }
        return uit;
    }

    /** Alles wat er aan één contact op de telefoon verandert. Het gaat er in één keer in, of helemaal niet. */
    private interface Werk { List<ContentProviderOperation> stappen(int begin); }

    private static ContentProviderOperation nogHetzelfde(long row, long versie, String rekening) {
        return ContentProviderOperation.newAssertQuery(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, row), rekening)).withValue(RawContacts.VERSION, versie).withExpectedCount(1).build();
    }

    /**
     * Voert een stapel uit. Wijzigde je net op dit moment een van deze contacten, dan weigert Android de hele stapel; daarna gaat elk contact
     * apart, en slaat dat ene over tot de volgende ronde. Geeft per werk het nummer van het contact, of 0 als het niet doorging.
     */
    private static long[] pasToe(ContentResolver cr, List<Werk> werk) throws IOException {
        long[] uit = new long[werk.size()];
        ArrayList<ContentProviderOperation> batch = new ArrayList<>();
        int[] begin = new int[werk.size()];
        for (int i = 0; i < uit.length; i++) { begin[i] = batch.size(); batch.addAll(werk.get(i).stappen(begin[i])); }
        if (batch.isEmpty()) return uit;
        try {
            ContentProviderResult[] er = cr.applyBatch(ContactsContract.AUTHORITY, batch);
            for (int i = 0; i < uit.length; i++) uit[i] = er[begin[i]].uri == null ? -1 : ContentUris.parseId(er[begin[i]].uri);
        } catch (OperationApplicationException e) {
            if (uit.length > 1) for (int i = 0; i < uit.length; i++) uit[i] = pasToe(cr, werk.subList(i, i + 1))[0];
        } catch (RemoteException e) {
            throw new IOException("Contacten bijwerken op de telefoon mislukt: " + e.getMessage(), e);
        }
        return uit;
    }

    /** Een stapel in opbouw: Android neemt per keer hoogstens 500 stappen en ongeveer 1 MB aan. */
    private static final class Stapel {
        final ContentResolver cr;
        final List<Werk> werk = new ArrayList<>();
        /** Bij welk werk een foto hoort: het contact dat er al was (0 voor een nieuw), en de basis die erbij hoort. */
        final Map<Integer, Object[]> fotos = new HashMap<>();
        int stappen = 0;
        long zwaar = 0;

        Stapel(ContentResolver cr) { this.cr = cr; }

        void erbij(Werk w, int aantal, long bytes, long row, Map<String, Object> metFoto) throws IOException {
            if (metFoto != null) fotos.put(werk.size(), new Object[]{row, metFoto});
            werk.add(w); stappen += aantal; zwaar += bytes;
            if (stappen >= 300 || zwaar >= 250_000) weg();
        }

        void weg() throws IOException {
            long[] rows = pasToe(cr, werk);
            for (Map.Entry<Integer, Object[]> e : fotos.entrySet()) {
                long row = rows[e.getKey()] == 0 ? 0 : (Long) e.getValue()[0] != 0 ? (Long) e.getValue()[0] : rows[e.getKey()];
                if (row > 0) onthoudFoto(cr, row, Json.asMap(e.getValue()[1]));
            }
            werk.clear(); fotos.clear(); stappen = 0; zwaar = 0;
        }
    }

    /** Android maakt van een foto zijn eigen versie. Pas daarna is te zien hoe die eruitziet, en later of iemand een andere koos. */
    private static void onthoudFoto(ContentResolver cr, long row, Map<String, Object> basis) throws IOException {
        basis.put("foto", Json.obj("cloud", foto(basis, "cloud"), "hier", lees(cr, row).foto));
        ContentValues v = new ContentValues();
        v.put(RawContacts.SYNC4, Json.stringify(basis));
        cr.update(ContentUris.withAppendedId(RawContacts.CONTENT_URI, row).buildUpon().appendQueryParameter(ContactsContract.CALLER_IS_SYNCADAPTER, "true").build(), v, null, null);
    }

    private static void naarTelefoon(Context c, CloudApi api, ContentResolver cr, String rekening, List<Local> lokaal, Map<String, Map<String, Object>> cloud) throws IOException {
        Stapel stapel = new Stapel(cr);
        Map<String, Local> have = new HashMap<>();
        for (Local l : lokaal) {
            if (l.weg || l.id == null) continue;
            if (!have.containsKey(l.id)) have.put(l.id, l);
            else if (!l.gewijzigd && l.hier.isEmpty()) wis(stapel, l, rekening); // hetzelfde contact nog een keer
        }
        Set<String> hier = new TreeSet<>();
        int metIets = 0;
        for (Map.Entry<String, Map<String, Object>> contact : cloud.entrySet()) {
            String id = contact.getKey();
            Map<String, Object> e = contact.getValue();
            Local l = have.get(id);
            if (Boolean.TRUE.equals(e.get("bekend")) && (l == null || !l.gewijzigd && l.hier.isEmpty())) continue;
            have.remove(id);
            Set<String> nu = l == null ? new TreeSet<>() : new TreeSet<>(Arrays.asList(l.hier.isEmpty() ? new String[0] : l.hier.split(",")));
            if (l == null || !l.gewijzigd || l.mag) nu = werkBij(stapel, api, cr, rekening, id, e, l, nu);
            if (!nu.isEmpty()) { metIets++; hier.addAll(nu); }
        }
        // Wat er in de cloud niet meer is. Wijzigde je het net op de telefoon, dan blijft het staan tot dat in de cloud staat.
        for (Local l : have.values()) if (!l.gewijzigd || l.mag) wis(stapel, l, rekening);
        stapel.weg();
        List<String> wat = new ArrayList<>();
        for (String s : hier) wat.add(Taal.t(c, ContactSamen.heetSoort(s)));
        String lijst = String.join(", ", wat);
        Prefs.setStr(c, "contacts.let", metIets == 0 ? null : Taal.t(c, metIets == 1 ? "Bij 1 contact staat iets dat alleen op deze telefoon blijft en niet naar je cloud gaat: " + lijst
                : "Bij " + metIets + " contacten staat iets dat alleen op deze telefoon blijft en niet naar je cloud gaat: " + lijst));
    }

    private static void wis(Stapel stapel, Local l, String rekening) throws IOException {
        stapel.erbij((begin) -> Arrays.asList(nogHetzelfde(l.row, l.versie, rekening), ContentProviderOperation.newDelete(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, l.row), rekening)).build()), 2, 0, l.row, null);
    }

    /** Zet één contact op de telefoon zoals de cloud het heeft. Geeft terug wat daar alleen op de telefoon staat. */
    private static Set<String> werkBij(Stapel stapel, CloudApi api, ContentResolver cr, String rekening, String id, Map<String, Object> e, Local l, Set<String> was) throws IOException {
        String revision = str(e.get("revision"));
        Map<String, Object> stand = ContactSamen.vanCloud(e);
        String kaal = "2-" + Bytes.sha256Hex(Bytes.utf8(Json.stringify(Json.list(stand, revision)))).substring(0, 16);
        boolean metFoto = Boolean.TRUE.equals(e.get("foto"));
        if (l != null && !l.gewijzigd && !l.mag && (metFoto ? kaal + "-foto" : kaal).equals(l.hash)) return was;

        byte[] foto = null;
        boolean gelezen = true;
        if (metFoto) {
            try { foto = api.contactFoto(id, revision); } catch (CloudApi.NotLoggedIn x) { throw x; } catch (IOException x) { gelezen = false; /* de volgende ronde weer */ }
        }
        Inhoud in = l == null ? new Inhoud() : lees(cr, l.row);
        if (l != null && l.gelezen > 0 && l.gelezen != in.versie) return was; // net weer gewijzigd: dat gaat de volgende ronde eerst naar de cloud
        Map<String, Object> basis = l == null ? ContactSamen.leeg() : basis(l, in, e);
        String merkWas = foto(basis, "cloud"), merkNu = gelezen ? merk(foto) : merkWas, merkHier = foto(basis, "hier");
        Plan plan = ContactSamen.plan(in.rijen, basis, stand);
        ContactSamen.Foto doe = ContactSamen.foto(in.foto, merkHier, merkNu, merkWas);
        if (doe == ContactSamen.Foto.ZET && foto == null) doe = ContactSamen.Foto.HOUD;
        if (doe == ContactSamen.Foto.HIER) plan.hier.add("foto");
        if (basis.get("gestuurd") != null) stand.put("gestuurd", basis.get("gestuurd"));
        if (basis.get("geprobeerd") != null) stand.put("geprobeerd", basis.get("geprobeerd"));
        stand.put("botst", ContactSamen.onthoud(basis, plan.anders));
        // Koos iemand aan twee kanten een andere foto, dan houdt elke kant de zijne; wat de cloud eerst had blijft hier staan, anders lijkt het straks één wijziging.
        stand.put("foto", Json.obj("cloud", doe == ContactSamen.Foto.HIER ? merkWas : merkNu, "hier", doe == ContactSamen.Foto.HIER ? merkHier : doe == ContactSamen.Foto.HOUD ? in.foto : doe == ContactSamen.Foto.ZET ? "?" : ""));

        byte[] nieuweFoto = doe == ContactSamen.Foto.ZET ? foto : null;
        boolean fotoWeg = doe == ContactSamen.Foto.ZET || doe == ContactSamen.Foto.WEG;
        long bytes = nieuweFoto == null ? 0 : nieuweFoto.length;
        for (Stap s : plan.stappen) if (s.waarden != null) for (Object w : s.waarden.values()) if (w instanceof String) bytes += 2L * ((String) w).length();
        String basisNu = Json.stringify(stand), hash = metFoto && foto != null ? kaal + "-foto" : kaal;
        Werk werk = (begin) -> {
            List<ContentProviderOperation> uit = new ArrayList<>();
            if (l != null) uit.add(nogHetzelfde(l.row, in.versie, rekening));
            Uri raw = asSync(RawContacts.CONTENT_URI, rekening);
            ContentProviderOperation.Builder b = l == null ? ContentProviderOperation.newInsert(raw).withValue(RawContacts.ACCOUNT_NAME, rekening).withValue(RawContacts.ACCOUNT_TYPE, ACCOUNT_TYPE)
                    : ContentProviderOperation.newUpdate(asSync(ContentUris.withAppendedId(RawContacts.CONTENT_URI, l.row), rekening)).withValue(RawContacts.DIRTY, 0);
            ContentProviderOperation zelf = b.withValue(RawContacts.SOURCE_ID, id).withValue(RawContacts.SYNC1, revision).withValue(RawContacts.SYNC2, hash)
                    .withValue(RawContacts.SYNC3, String.join(",", plan.hier)).withValue(RawContacts.SYNC4, basisNu).build();
            if (l == null) uit.add(zelf);
            for (Stap s : plan.stappen) uit.add(stap(s, l, begin, rekening));
            if (fotoWeg) for (Rij r : in.rijen) if (r.mime.equals(ContactSamen.FOTO)) uit.add(ContentProviderOperation.newDelete(gegeven(r.id)).build());
            if (nieuweFoto != null) uit.add(bij(l, begin, rekening).withValue(Data.MIMETYPE, Photo.CONTENT_ITEM_TYPE).withValue(Photo.PHOTO, nieuweFoto).build());
            if (l != null) uit.add(zelf);
            return uit;
        };
        stapel.erbij(werk, plan.stappen.size() + 4, bytes + 2L * basisNu.length(), l == null ? 0 : l.row, nieuweFoto == null ? null : stand);
        return plan.hier;
    }

    private static ContentProviderOperation.Builder bij(Local l, int begin, String rekening) {
        ContentProviderOperation.Builder b = ContentProviderOperation.newInsert(asSync(Data.CONTENT_URI, rekening));
        return l == null ? b.withValueBackReference(Data.RAW_CONTACT_ID, begin) : b.withValue(Data.RAW_CONTACT_ID, l.row);
    }

    private static ContentProviderOperation stap(Stap s, Local l, int begin, String rekening) {
        if (s.waarden == null) return ContentProviderOperation.newDelete(gegeven(s.rij)).build();
        ContentProviderOperation.Builder b = s.rij == 0 ? bij(l, begin, rekening).withValue(Data.MIMETYPE, s.mime) : ContentProviderOperation.newUpdate(gegeven(s.rij));
        for (Map.Entry<String, Object> w : s.waarden.entrySet()) b.withValue(w.getKey(), w.getValue());
        return b.build();
    }

    // ───────── Zelfcontrole: staat aan twee kanten hetzelfde? ─────────

    /** @param hier wat er op de telefoon staat ({@link #hier}): ook een contact dat al onder Google bekend is telt mee als het hier nog staat. */
    static Map<String, String> inCloud(Context c, CloudApi api, Set<String> hier) throws IOException {
        Map<String, String> uit = new HashMap<>();
        for (Map.Entry<String, Map<String, Object>> e : opId(contacten(c, api)).entrySet())
            if (!Boolean.TRUE.equals(e.getValue().get("bekend")) || hier.contains(e.getKey())) uit.put(e.getKey(), ContactSamen.merk(ContactSamen.vanCloud(e.getValue()), ContactSamen.leeg(), new HashSet<>()));
        return uit;
    }

    /** Wat er echt in de contacten-app staat, onder het account van deze cloud. */
    static Map<String, String> hier(Context c) throws IOException {
        ContentResolver cr = c.getContentResolver();
        String rekening = Clouds.rekening(c);
        Map<Long, List<Rij>> per = new HashMap<>();
        List<Local> staat = new ArrayList<>();
        for (Local l : alle(cr, rekening)) if (!l.deleted && !l.gewijzigd) { staat.add(l); per.put(l.row, new ArrayList<>()); }
        try (Cursor cur = cr.query(Data.CONTENT_URI, KOLOMMEN, RawContacts.ACCOUNT_TYPE + " = ? AND " + RawContacts.ACCOUNT_NAME + " = ? AND " + Data.MIMETYPE + " <> ?", new String[]{ACCOUNT_TYPE, rekening, Photo.CONTENT_ITEM_TYPE}, null)) {
            while (cur != null && cur.moveToNext()) { List<Rij> l = per.get(cur.getLong(0)); if (l != null) l.add(rij(cur)); }
        }
        Map<String, String> uit = new HashMap<>();
        for (Local l : staat) {
            Map<String, Object> basis = l.basis == null ? ContactSamen.leeg() : Json.parseObject(l.basis);
            uit.put(l.id, ContactSamen.merk(ContactSamen.vanTelefoon(per.get(l.row), basis), basis, new HashSet<>(Arrays.asList(l.hier.split(",")))));
        }
        return uit;
    }

    /** Hoeveel je in de contacten-app wijzigde dat nog niet naar je cloud is. */
    static int wacht(Context c) throws IOException {
        int n = 0;
        for (Local l : alle(c.getContentResolver(), Clouds.rekening(c))) if (l.gewijzigd) n++;
        return n;
    }

    static int run(Context c, CloudApi api) throws IOException {
        if (!Prefs.flag(c, Prefs.CONTACTS) || !permitted(c)) return -1;
        if (Clouds.weg(c)) return -1; // intussen losgekoppeld
        ensureAccount(c);
        String rekening = Clouds.rekening(c);
        ContentResolver cr = c.getContentResolver();
        List<Local> lokaal = alle(cr, rekening);
        Map<String, Map<String, Object>> cloud = opId(contacten(c, api));
        if (naarCloud(c, api, cr, rekening, lokaal, cloud)) cloud = opId(contacten(c, api));
        naarTelefoon(c, api, cr, rekening, lokaal, cloud);
        Prefs.setNum(c, "contacts.last", System.currentTimeMillis());
        Prefs.setNum(c, "contacts.count", cloud.size());
        return cloud.size();
    }

    private static String str(Object o) { return o == null ? "" : Json.jsString(o).trim(); }
}
