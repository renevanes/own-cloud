package nl.eigencloud.app;

import android.content.Context;
import android.os.Environment;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Map;
import java.util.function.BooleanSupplier;

import javax.crypto.Cipher;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;
import nl.eigencloud.core.kopie.KopieRonde;
import nl.eigencloud.core.kopie.Leesslot;

/**
 * Een versleutelde kopie van je cloud op deze telefoon (src/zekerheid/telefoonkopie.ts), zodat je bij je mail, agenda en bestanden kunt als er even geen
 * cloud is. Alleen voor de eigenaar en alleen als je hem zelf aanzet. De bestanden staan er zoals in de back-up: versleuteld. De sleutel om ze te lezen
 * ligt in de beveiligde hardware van de telefoon en komt er pas uit na je vingerafdruk of pincode ({@link KopieSlot}).
 *
 * Ophalen doet {@link KopieJob}; het vergelijken en ophalen zelf staat in {@link KopieRonde}.
 *
 * De kopie is er ook voor als iemand anders je cloud in handen heeft. Wat de cloud of zijn pagina vraagt, kan hem daarom niet meteen weghalen: dat vraagt
 * de app zelf ({@link KopieVraag}), of de versleutelde kopie blijft nog dertig dagen apart staan ({@link #apart}).
 */
final class Kopie {
    private Kopie() {}

    static final String AAN = "kopie.aan";
    private static final String DELEN = "kopie.delen", MAX = "kopie.max", REST = "kopie.rest", REST_BYTES = "kopie.restBytes", WEEK = "kopie.week", ID = "kopie.id", KLAAR = "kopie.klaar", HEEL = "kopie.heel", BYTES = "kopie.bytes", BESTANDEN = "kopie.bestanden",
            TOTAAL = "kopie.totaal", TOTAAL_BYTES = "kopie.totaalBytes", REDEN = "kopie.reden", SLEUTEL = "kopie.sleutel",
            KENMERK = "kopie.kenmerk", AKKOORD = "kopie.akkoord";
    /** De ronde die nu loopt, met zijn cloud; null = er loopt niets. */
    private static volatile String bezig;

    static File map(Context c) {
        File buiten = Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState()) ? c.getExternalFilesDir(null) : null;
        return new File(buiten != null ? buiten : c.getFilesDir(), "kopie" + Clouds.achter(c));
    }

    static boolean aan(Context c) { return Prefs.flag(c, AAN); }

    /** Staat er iets om te openen? */
    static boolean er(Context c) { return !KopieRonde.snapshots(map(c)).isEmpty(); }

    private static String sleutelNaam(Context c) { return SLEUTEL + Clouds.achter(c); }

    /** Het slot op de leessleutels: gaat pas open nadat jij je hebt laten zien ({@link KopieSlot}). */
    static Cipher slot(Context c) throws GeneralSecurityException, IOException { return KopieSlot.slot(sleutelNaam(c)); }

    /** De sleutels om te lezen, met dat slot. */
    static Leesslot.Sleutels sleutels(Context c, Cipher slot) throws GeneralSecurityException {
        byte[] b = KopieSlot.open(slot, DeviceSecrets.get(c, sleutelNaam(c)));
        return new Leesslot.Sleutels(Arrays.copyOf(b, 32), Arrays.copyOfRange(b, 32, b.length));
    }

    /** Het slot doet het nooit meer (de schermvergrendeling was even weg): dan blijft alleen de herstelsleutel over. */
    static void zonderSleutel(Context c) {
        DeviceSecrets.remove(c, sleutelNaam(c));
        Keystore.delete(sleutelNaam(c));
    }

    static boolean heeftSleutel(Context c) { return DeviceSecrets.dicht(c, sleutelNaam(c)) != null; }

    /** Voor het scherm Telefoon in je cloud (web/schermen/telefoon.js). */
    static Map<String, Object> info(Context c) {
        String id = Prefs.str(c, ID);
        if (id == null) { id = Bytes.hex(Bytes.random(16)); Prefs.setStr(c, ID, id); }
        return Json.obj("id", id, "aan", aan(c), "delen", delen(c), "max", Prefs.num(c, MAX), "week", Prefs.flag(c, WEEK), "slot", Appslot.kan(c), "bezig", bezig != null && bezig.equals(id), "er", er(c),
                "klaar", Prefs.num(c, KLAAR), "heel", Prefs.num(c, HEEL), "bytes", Prefs.num(c, BYTES), "bestanden", Prefs.num(c, BESTANDEN), "totaal", Prefs.num(c, TOTAAL),
                "totaalBytes", Prefs.num(c, TOTAAL_BYTES), "rest", Prefs.num(c, REST), "restBytes", Prefs.num(c, REST_BYTES), "reden", Prefs.str(c, REDEN), "bewaard", bewaard(c), "vrij", vrij(c) / 100_000_000 * 100_000_000); // afgerond: anders tekent het scherm zich steeds opnieuw
    }

    private static long vrij(Context c) {
        File m = map(c);
        while (m != null && !m.exists()) m = m.getParentFile();
        return m == null ? 0 : m.getUsableSpace();
    }

    /** Aanzetten, met wat de cloud op POST /api/security/telefoonkopie antwoordde. Zonder schermvergrendeling niet: dan ligt alles voor het oprapen. */
    static boolean zetAan(Context c, Map<String, Object> k) {
        if (!Appslot.kan(c)) return false;
        String kenmerk;
        try {
            Leesslot.Sleutels s = Leesslot.vanCloud(Json.str(k, "db"), Json.str(k, "bestanden"));
            // Wat er staat van andere sleutels past hier niet bij, en wat er minder zou worden gaat niet zomaar weg.
            if (er(c) && (!s.kenmerk().equals(Prefs.str(c, KENMERK)) || minder(c, k))) apart(c);
            if (!DeviceSecrets.putNu(c, sleutelNaam(c), KopieSlot.dicht(sleutelNaam(c), Bytes.concat(s.db, s.bestanden)))) return false;
            kenmerk = s.kenmerk();
        } catch (GeneralSecurityException | RuntimeException e) { return false; }
        bewaar(c, k);
        Prefs.setStr(c, KENMERK, kenmerk);
        Prefs.setStr(c, REDEN, null);
        Prefs.setFlag(c, AKKOORD, false);
        Prefs.setFlag(c, AAN, true);
        KopieJob.plan(c);
        KopieJob.nu(c);
        return true;
    }

    private static String delen(Context c) { String s = Prefs.str(c, DELEN); return s == null ? "" : s; }

    /** Wat er meegaat ("bijlagen,bestanden"), hoeveel ruimte het mag nemen in bytes (0 = zoveel als er past), en of elke week genoeg is. */
    private static void bewaar(Context c, Map<String, Object> k) {
        String delen = Json.str(k, "delen");
        Number max = Json.num(k, "max");
        if (delen != null && delen.matches("[a-z,]{0,60}")) Prefs.setStr(c, DELEN, delen);
        if (max != null) Prefs.setNum(c, MAX, Math.max(0, max.longValue()));
        Prefs.setFlag(c, WEEK, Boolean.TRUE.equals(k.get("week")));
    }

    /** Zou er met deze keuze iets van de telefoon gaan: een deel dat je niet meer wilt, of minder ruimte dan de kopie nu neemt? */
    static boolean minder(Context c, Map<String, Object> k) {
        String delen = Json.str(k, "delen");
        Number max = Json.num(k, "max");
        return KopieRegel.minder(delen(c), delen == null ? delen(c) : delen, max == null ? Prefs.num(c, MAX) : max.longValue(), Prefs.num(c, BYTES));
    }

    /** Een andere keuze. Geldt meteen: wat er niet meer bij hoort, gaat weg zodra de volgende ronde begint. Wordt het minder, dan alleen na {@link KopieVraag}. */
    static void kies(Context c, Map<String, Object> k) {
        String was = keuze(c);
        if (minder(c, k)) Prefs.setFlag(c, AKKOORD, true);
        bewaar(c, k);
        if (aan(c) && !was.equals(keuze(c))) { Prefs.setNum(c, KLAAR, 0); KopieJob.nu(c); }
    }

    private static String keuze(Context c) { return delen(c) + " " + Prefs.num(c, MAX); }

    /** Je zei dat het klopt dat er veel weg is: de volgende ronde neemt het over. */
    static void akkoord(Context c) {
        Prefs.setFlag(c, AKKOORD, true);
        Prefs.setStr(c, REDEN, null);
        KopieJob.nu(c);
    }

    /**
     * Stoppen. De cloud hoort het van de pagina, of vanzelf doordat de telefoon er niet meer bij mag. De sleutel gaat altijd meteen weg. {@code meteen}: ook
     * de kopie zelf, en dat kies jij alleen zelf ({@link KopieVraag}). Anders blijft hij nog even versleuteld staan.
     */
    static void vergeet(Context c, boolean meteen) {
        Prefs.setFlag(c, AAN, false);
        zonderSleutel(c);
        if (meteen) weg(map(c)); else apart(c);
        opnieuw(c);
        KopieJob.plan(c);
    }

    private static void opnieuw(Context c) {
        for (String k : new String[] {KLAAR, HEEL, BYTES, BESTANDEN, TOTAAL, TOTAAL_BYTES, REST, REST_BYTES}) Prefs.setNum(c, k, 0);
        for (String k : new String[] {REDEN, KENMERK}) Prefs.setStr(c, k, null);
        Prefs.setFlag(c, AKKOORD, false);
    }

    /** Eerst opzij: een ronde die nog loopt kan er dan niets meer in zetten waar je weer iets aan hebt. */
    private static void weg(File m) {
        File weg = new File(m.getParentFile(), "kopie.weg-" + Bytes.hex(Bytes.random(4)));
        boolean opzij = m.renameTo(weg);
        new Thread(() -> KopieRonde.weg(opzij ? weg : m), "eigen-kopie-weg").start();
    }

    /** Bij de start van de app: wat er van een vorige keer openen of weggooien nog stond, en wat lang genoeg apart stond. */
    static void ruimOp(Context c) {
        KopieRonde.weg(open(c));
        File[] l = map(c).getParentFile().listFiles();
        if (l != null) for (File f : l) if (f.getName().startsWith("kopie") && f.getName().contains(".weg-")) KopieRonde.weg(f);
        for (File f : KopieRegel.apart(l)) if (KopieRegel.voorbij(f.getName(), System.currentTimeMillis())) KopieRonde.weg(f);
    }

    // ───────── Een kopie die apart staat ─────────

    /** Zet de kopie apart: versleuteld, zonder sleutel op deze telefoon. Alleen je herstelsleutel opent hem nog. Na dertig dagen gaat hij vanzelf weg. */
    private static void apart(Context c) {
        File m = map(c);
        if (!er(c)) { weg(m); return; } // zonder database heb je er niets aan
        Map<String, Object> wat = Json.obj("naam", Clouds.naam(c), "bytes", Prefs.num(c, BYTES));
        File naar = new File(m.getParentFile(), KopieRegel.naam(System.currentTimeMillis(), Clouds.nr(c)));
        try (java.io.FileOutputStream uit = new java.io.FileOutputStream(new File(m, "wat.json"))) { uit.write(Bytes.utf8(Json.stringify(wat))); } catch (IOException e) { /* dan zonder naam */ }
        if (!m.renameTo(naar)) weg(m);
        opnieuw(c);
    }

    /** Wat er apart staat: [{map, naam, tot, bytes}], het nieuwste eerst. */
    static java.util.List<Object> bewaard(Context c) {
        java.util.List<Object> uit = new java.util.ArrayList<>();
        for (File f : KopieRegel.apart(map(c).getParentFile().listFiles())) {
            Map<String, Object> wat = Json.obj();
            try { wat = Json.parseObject(new String(java.nio.file.Files.readAllBytes(new File(f, "wat.json").toPath()), java.nio.charset.StandardCharsets.UTF_8)); } catch (IOException | RuntimeException e) { /* dan zonder naam */ }
            uit.add(Json.obj("map", f.getName(), "naam", wat.get("naam") == null ? "Eigen Cloud" : wat.get("naam"), "tot", KopieRegel.tot(f.getName()), "bytes", wat.get("bytes")));
        }
        return uit;
    }

    /** De map die apart staat onder deze naam, of null. */
    static File bewaard(Context c, String naam) {
        for (File f : KopieRegel.apart(map(c).getParentFile().listFiles())) if (f.getName().equals(naam)) return f;
        return null;
    }

    /** Je wilt hem niet meer: nu weg. */
    static void bewaardWeg(Context c, String naam) {
        File f = bewaard(c, naam);
        if (f != null) weg(f);
    }

    /** Hier staat de leesbare database zolang het scherm open is, buiten het bereik van andere apps en van reservekopieën. */
    static File open(Context c) { return new File(c.getNoBackupFilesDir(), "kopie-open"); }

    static boolean beurt(Context c) {
        return aan(c) && KopieRegel.beurt(System.currentTimeMillis(), Calendar.getInstance().get(Calendar.HOUR_OF_DAY), Prefs.num(c, KLAAR), Prefs.flag(c, WEEK));
    }

    /** Eén ronde. Geeft terug of er meteen nog een nodig is: de tijd was op, maar er was nog werk. */
    static boolean ronde(Context c, BooleanSupplier stop, long tot) {
        CloudApi api = CloudApi.fromApp(c);
        if (api == null) { Prefs.setStr(c, REDEN, "inlog"); return false; }
        String id = Json.str(info(c), "id");
        String keuze = keuze(c), delen = delen(c);
        long max = Prefs.num(c, MAX);
        BooleanSupplier op = () -> System.currentTimeMillis() > tot, uit = () -> stop.getAsBoolean() || !aan(c) || api.afgemeld() || !keuze.equals(keuze(c));
        bezig = id;
        try {
            KopieRonde.Uitslag u = new KopieRonde(map(c), new VanCloud(api), new KopieRonde.Toestel() {
                @Override public long nu() { return System.currentTimeMillis(); }

                @Override public long vrij() { return Kopie.vrij(c); }

                @Override public boolean stop() { return op.getAsBoolean() || uit.getAsBoolean(); }

                @Override public void voortgang(int bestanden, int totaal, long bytes, long totaalBytes) { stand(c, bestanden, totaal, bytes, totaalBytes); }
            }).draai(delen, max, Prefs.str(c, KENMERK), Prefs.flag(c, AKKOORD));
            if (!aan(c)) return false; // intussen uitgezet: er is niets meer te bewaren
            if (u.veel || u.anderSlot) { // er is niets veranderd: ook de stand blijft die van de vorige ronde
                Prefs.setStr(c, REDEN, u.veel ? "veel" : "slot");
                meld(c, api, id, delen, max, 0);
                return false;
            }
            if (u.slot != null && Prefs.str(c, KENMERK) == null) Prefs.setStr(c, KENMERK, u.slot);
            if (u.klaar) Prefs.setFlag(c, AKKOORD, false);
            stand(c, u.bestanden, u.totaal, u.bytes, u.totaalBytes);
            Prefs.setNum(c, REST, u.rest);
            Prefs.setNum(c, REST_BYTES, u.restBytes);
            if (u.heel > 0) Prefs.setNum(c, HEEL, u.heel);
            if (u.klaar && keuze.equals(keuze(c))) Prefs.setNum(c, KLAAR, System.currentTimeMillis());
            Prefs.setStr(c, REDEN, u.vol ? "vol" : u.fout instanceof CloudApi.NotLoggedIn ? "inlog" : u.fout != null ? "verbinding" : null);
            meld(c, api, id, delen, max, u.heel);
            return !u.klaar && !u.vol && u.fout == null && op.getAsBoolean() && !uit.getAsBoolean();
        } catch (CloudApi.NotLoggedIn e) {
            Prefs.setStr(c, REDEN, "inlog");
        } catch (IOException e) {
            if (!stop.getAsBoolean() && !op.getAsBoolean()) Prefs.setStr(c, REDEN, "verbinding");
            return op.getAsBoolean() && !uit.getAsBoolean();
        } finally {
            bezig = null;
        }
        return false;
    }

    private static void stand(Context c, int bestanden, int totaal, long bytes, long totaalBytes) {
        Prefs.setNum(c, BESTANDEN, bestanden);
        Prefs.setNum(c, TOTAAL, totaal);
        Prefs.setNum(c, BYTES, bytes);
        Prefs.setNum(c, TOTAAL_BYTES, totaalBytes);
    }

    /** De cloud vertellen hoe ver we zijn, voor Gezondheid. Kent hij deze telefoon niet meer, dan zette iemand hem daar uit: niet meer ophalen, maar wel laten staan wat er staat. */
    private static void meld(Context c, CloudApi api, String id, String delen, long max, long heel) {
        Map<String, Object> m = Json.obj("bytes", Prefs.num(c, BYTES), "bestanden", Prefs.num(c, BESTANDEN), "totaal", Prefs.num(c, TOTAAL), "delen", delen, "max", max,
                "rest", Prefs.num(c, REST), "restBytes", Prefs.num(c, REST_BYTES));
        String reden = Prefs.str(c, REDEN);
        if (heel > 0) m.put("heel", heel);
        if (reden != null && reden.matches("vol|veel|slot")) m.put("reden", reden);
        try {
            api.sendJson("POST", "/api/telefoonkopie/" + id + "/stand", m);
        } catch (CloudApi.Refused e) {
            if (e.status == 404) { Prefs.setFlag(c, AAN, false); KopieJob.plan(c); }
        } catch (IOException e) { /* de volgende ronde weer */ }
    }

    /** De cloud als bron, met de sessie van de app. */
    private static final class VanCloud implements KopieRonde.Bron {
        private final CloudApi api;
        private volatile String slot;

        VanCloud(CloudApi api) { this.api = api; }

        @Override public String slot() { return slot; }

        @Override public InputStream lijst(String delen, long max) throws IOException { return haal("/api/telefoonkopie/lijst?delen=" + delen + "&max=" + max); }

        @Override public InputStream bestand(String naam) throws IOException { return haal("/api/telefoonkopie/bestand?naam=" + java.net.URLEncoder.encode(naam, "UTF-8")); }

        private InputStream haal(String pad) throws IOException {
            HttpURLConnection h = api.stroom(pad);
            int status = h.getResponseCode();
            if (status == 200 && !pad.contains("naam=")) slot = h.getHeaderField("x-kopie-slot");
            if (status == 200) return h.getInputStream(); // dichtdoen houdt de verbinding vast voor het volgende bestand
            h.disconnect();
            if (status == 401) throw new CloudApi.NotLoggedIn();
            if (status == 404 && pad.contains("naam=")) return null;
            if (status == 503 && h.getHeaderField("Retry-After") != null) throw new KopieRonde.Later("nu niet");
            throw new IOException("kopie → " + status);
        }
    }
}
