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
 */
final class Kopie {
    private Kopie() {}

    static final String AAN = "kopie.aan";
    private static final String DELEN = "kopie.delen", MAX = "kopie.max", REST = "kopie.rest", REST_BYTES = "kopie.restBytes", WEEK = "kopie.week", ID = "kopie.id", KLAAR = "kopie.klaar", HEEL = "kopie.heel", BYTES = "kopie.bytes", BESTANDEN = "kopie.bestanden",
            TOTAAL = "kopie.totaal", TOTAAL_BYTES = "kopie.totaalBytes", REDEN = "kopie.reden", SLEUTEL = "kopie.sleutel";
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
                "totaalBytes", Prefs.num(c, TOTAAL_BYTES), "rest", Prefs.num(c, REST), "restBytes", Prefs.num(c, REST_BYTES), "reden", Prefs.str(c, REDEN), "vrij", vrij(c) / 100_000_000 * 100_000_000); // afgerond: anders tekent het scherm zich steeds opnieuw
    }

    private static long vrij(Context c) {
        File m = map(c);
        while (m != null && !m.exists()) m = m.getParentFile();
        return m == null ? 0 : m.getUsableSpace();
    }

    /** Aanzetten, met wat de cloud op POST /api/security/telefoonkopie antwoordde. Zonder schermvergrendeling niet: dan ligt alles voor het oprapen. */
    static boolean zetAan(Context c, Map<String, Object> k) {
        if (!Appslot.kan(c)) return false;
        try {
            Leesslot.Sleutels s = Leesslot.vanCloud(Json.str(k, "db"), Json.str(k, "bestanden"));
            if (!DeviceSecrets.putNu(c, sleutelNaam(c), KopieSlot.dicht(sleutelNaam(c), Bytes.concat(s.db, s.bestanden)))) return false;
        } catch (GeneralSecurityException | RuntimeException e) { return false; }
        bewaar(c, k);
        Prefs.setStr(c, REDEN, null);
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

    /** Een andere keuze. Geldt meteen: wat er niet meer bij hoort, gaat weg zodra de volgende ronde begint. */
    static void kies(Context c, Map<String, Object> k) {
        String was = keuze(c);
        bewaar(c, k);
        if (aan(c) && !was.equals(keuze(c))) { Prefs.setNum(c, KLAAR, 0); KopieJob.nu(c); }
    }

    private static String keuze(Context c) { return delen(c) + " " + Prefs.num(c, MAX); }

    /** Stoppen, en alles weg van de telefoon. De cloud hoort het van de pagina, of vanzelf doordat de telefoon er niet meer bij mag. */
    static void vergeet(Context c) {
        Prefs.setFlag(c, AAN, false);
        zonderSleutel(c);
        for (String k : new String[] {KLAAR, HEEL, BYTES, BESTANDEN, TOTAAL, TOTAAL_BYTES, REST, REST_BYTES}) Prefs.setNum(c, k, 0);
        Prefs.setStr(c, REDEN, null);
        File m = map(c), weg = new File(m.getParentFile(), m.getName() + ".weg-" + Bytes.hex(Bytes.random(4)));
        // Eerst opzij: een ronde die nog loopt kan er dan niets meer in zetten waar je weer iets aan hebt.
        boolean opzij = m.renameTo(weg);
        new Thread(() -> { KopieRonde.weg(opzij ? weg : m); ruimOp(c); }, "eigen-kopie-weg").start();
        KopieJob.plan(c);
    }

    /** Bij de start van de app: wat er van een vorige keer openen of weggooien nog stond. */
    static void ruimOp(Context c) {
        KopieRonde.weg(open(c));
        File[] l = map(c).getParentFile().listFiles();
        if (l != null) for (File f : l) if (f.getName().startsWith("kopie") && f.getName().contains(".weg-")) KopieRonde.weg(f);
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
            }).draai(delen, max);
            if (!aan(c)) return false; // intussen uitgezet: er is niets meer te bewaren
            stand(c, u.bestanden, u.totaal, u.bytes, u.totaalBytes);
            Prefs.setNum(c, REST, u.rest);
            Prefs.setNum(c, REST_BYTES, u.restBytes);
            if (u.heel > 0) Prefs.setNum(c, HEEL, u.heel);
            if (u.klaar && keuze.equals(keuze(c))) Prefs.setNum(c, KLAAR, System.currentTimeMillis());
            Prefs.setStr(c, REDEN, u.vol ? "vol" : u.fout instanceof CloudApi.NotLoggedIn ? "inlog" : u.fout != null ? "verbinding" : null);
            meld(c, api, id, delen, max, u);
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
    private static void meld(Context c, CloudApi api, String id, String delen, long max, KopieRonde.Uitslag u) {
        Map<String, Object> m = Json.obj("bytes", u.bytes, "bestanden", u.bestanden, "totaal", u.totaal, "delen", delen, "max", max, "rest", u.rest, "restBytes", u.restBytes);
        if (u.heel > 0) m.put("heel", u.heel);
        if (u.vol) m.put("reden", "vol");
        try {
            api.sendJson("POST", "/api/telefoonkopie/" + id + "/stand", m);
        } catch (CloudApi.Refused e) {
            if (e.status == 404) { Prefs.setFlag(c, AAN, false); KopieJob.plan(c); }
        } catch (IOException e) { /* de volgende ronde weer */ }
    }

    /** De cloud als bron, met de sessie van de app. */
    private static final class VanCloud implements KopieRonde.Bron {
        private final CloudApi api;

        VanCloud(CloudApi api) { this.api = api; }

        @Override public InputStream lijst(String delen, long max) throws IOException { return haal("/api/telefoonkopie/lijst?delen=" + delen + "&max=" + max); }

        @Override public InputStream bestand(String naam) throws IOException { return haal("/api/telefoonkopie/bestand?naam=" + java.net.URLEncoder.encode(naam, "UTF-8")); }

        private InputStream haal(String pad) throws IOException {
            HttpURLConnection h = api.stroom(pad);
            int status = h.getResponseCode();
            if (status == 200) return h.getInputStream(); // dichtdoen houdt de verbinding vast voor het volgende bestand
            h.disconnect();
            if (status == 401) throw new CloudApi.NotLoggedIn();
            if (status == 404 && pad.contains("naam=")) return null;
            if (status == 503 && h.getHeaderField("Retry-After") != null) throw new KopieRonde.Later("nu niet");
            throw new IOException("kopie → " + status);
        }
    }
}
