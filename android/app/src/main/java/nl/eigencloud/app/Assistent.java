package nl.eigencloud.app;

import android.app.ActivityManager;
import android.app.DownloadManager;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

import nl.eigencloud.core.AiModellen;
import nl.eigencloud.core.AiMotor;
import nl.eigencloud.core.AiSpraak;
import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * De AI-assistent op deze telefoon: een taalmodel ophalen en ermee antwoorden, zonder dat er iets de telefoon uitgaat. Welke
 * modellen er zijn staat vast in de app (AiModellen, dezelfde lijst als op de server): een pagina kan alleen een
 * naam uit die lijst kiezen. Android haalt het bestand op (gaat door als de app dicht is); daarna wordt het gecontroleerd en
 * naar de privémap van de app gekopieerd. Het scherm is web/features/assistent.js, de brug staat in MainActivity.
 */
final class Assistent {
    private static final long MB = 1024 * 1024, RUIMTE = 1024 * MB, RUST = 3 * 60_000;
    private static final String GEKOZEN = "ai.model", GEKOZEN_SPRAAK = "ai.spraak", SPRAAK = "spraak-", ALLES = "ai.mobiel", TAAK = "ai.taak.", FOUT = "ai.fout.";
    private static Assistent zelf;

    static synchronized Assistent get(Context c) {
        if (zelf == null) zelf = new Assistent(c.getApplicationContext());
        return zelf;
    }

    private final Context c;
    /** Taalmodellen om te antwoorden, en spraakmodellen om je te verstaan (id begint met "spraak-"). */
    private final List<Object> modellen, spraak = new ArrayList<>();
    /** Rekenen en controleren gebeuren na elkaar, elk op een eigen draad. */
    private final ExecutorService rekenen = Executors.newSingleThreadExecutor(), nakijken = Executors.newSingleThreadExecutor();
    private final Handler klok = new Handler(Looper.getMainLooper());
    private final Runnable rust = this::sluit;
    private volatile Consumer<Object> melder = (o) -> { };
    private volatile String controle;
    private volatile int gestopt, bezig;
    private volatile AiMotor motor;
    private String motorModel;

    private Assistent(Context c) {
        this.c = c;
        List<Object> l = new ArrayList<>();
        try { l = AiModellen.lijst(lees("www/modellen.json"), lees("www/ai-modellen.json")); }
        catch (IOException | RuntimeException e) { /* zonder lijst is er niets te kiezen */ }
        modellen = l;
        try {
            for (Object o : Json.asList(Json.parse(lees("www/spraakmodellen.json")))) {
                Map<String, Object> m = Json.asMap(o);
                m.put("id", SPRAAK + Json.str(m, "id"));
                spraak.add(m);
            }
        } catch (IOException | RuntimeException e) { /* dan kan alleen je cloud je verstaan */ }
    }

    private String lees(String bestand) throws IOException {
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getAssets().open(bestand), StandardCharsets.UTF_8))) {
            StringBuilder t = new StringBuilder();
            for (String regel; (regel = r.readLine()) != null; ) t.append(regel);
            return t.toString();
        }
    }

    void melder(Consumer<Object> m) { melder = m; }

    // ───────── Wat kan deze telefoon? ─────────
    private File programma() { return new File(c.getApplicationInfo().nativeLibraryDir, "libllm.so"); }

    private File oor() { return new File(c.getApplicationInfo().nativeLibraryDir, "libwhisper.so"); }

    /** null = het kan; anders waarom niet. Op een ander soort processor staat er alleen een plaatshouder in de app. */
    private String reden() {
        if (programma().length() < MB || modellen.isEmpty()) return "Deze telefoon heeft een ander soort processor. De assistent in je cloud werkt wel.";
        if ("arm64-v8a".equals(Build.SUPPORTED_ABIS[0]) && !rekent()) return "De processor van deze telefoon is te oud. De assistent in je cloud werkt wel.";
        return null;
    }

    /** De motor gebruikt rekenopdrachten die processors van voor ongeveer 2018 niet kennen. */
    private static boolean rekent() {
        try (BufferedReader r = new BufferedReader(new FileReader("/proc/cpuinfo"))) {
            for (String l; (l = r.readLine()) != null; ) if (l.startsWith("Features")) return l.contains("asimddp") && l.contains("asimdhp");
        } catch (IOException e) { /* niet te lezen: dan proberen */ }
        return true;
    }

    private ActivityManager.MemoryInfo geheugen() {
        ActivityManager.MemoryInfo i = new ActivityManager.MemoryInfo();
        c.getSystemService(ActivityManager.class).getMemoryInfo(i);
        return i;
    }

    private Map<String, Object> model(String id) {
        for (List<Object> l : List.of(modellen, spraak)) for (Object o : l) if (Json.str(o, "id").equals(id)) return Json.asMap(o);
        return null;
    }
    private static String keuze(String id) { return id.startsWith(SPRAAK) ? GEKOZEN_SPRAAK : GEKOZEN; }
    private static long getal(Object m, String k) { return Json.num(m, k).longValue(); }
    private boolean past(Object m) { return geheugen().totalMem / MB >= getal(m, "totaal"); }
    private File bestand(Object m) { return new File(new File(c.getNoBackupFilesDir(), "ai"), Json.str(m, "id") + "-" + Json.str(m, "sha256").substring(0, 12) + ".gguf"); }
    private boolean klaar(Object m) { return bestand(m).length() == getal(m, "grootte"); }

    /** Wat het scherm moet weten; kijkt ook of een bestand binnen is en controleert het dan. */
    synchronized String info() {
        String nee = reden();
        if (nee != null) return Json.stringify(Json.obj("kan", false, "reden", nee, "modellen", Json.list()));
        List<Object> lijst = new ArrayList<>();
        String aanrader = null, gekozen = Prefs.str(c, GEKOZEN);
        for (Object m : modellen) {
            String id = Json.str(m, "id");
            boolean past = past(m);
            Object nieuwer = AiModellen.opvolger(modellen, m, geheugen().totalMem / MB);
            // Het grootste model is op een telefoon traag: dat kies je zelf. En een telefoon met 4 GB heeft er zelden genoeg van vrij voor het middelste.
            if (past && nieuwer == null && !Json.truthy(Json.path(m, "zelfKiezen")) && (aanrader == null || geheugen().totalMem / MB >= 5000)) aanrader = id;
            Map<String, Object> r = Json.obj("id", id, "naam", Json.str(m, "naam"), "versie", Json.str(m, "versie"), "uitleg", Json.str(m, "uitleg"), "grootte", getal(m, "grootte"), "past", past,
                    "opvolger", nieuwer == null ? null : Json.str(nieuwer, "id"));
            stand(m, id, r);
            lijst.add(r);
        }
        return Json.stringify(Json.obj("kan", true, "gekozen", gekozen, "aanrader", aanrader, "wifi", !Prefs.flag(c, ALLES), "modellen", lijst, "spraak", spraakInfo()));
    }

    /** Welke spraakmodellen er zijn. De naam en uitleg staan in het scherm; het snelle model raden we aan, want op de rest wacht je langer. */
    private Object spraakInfo() {
        if (oor().length() < MB) return null;
        List<Object> lijst = new ArrayList<>();
        for (Object m : spraak) {
            String id = Json.str(m, "id");
            Map<String, Object> r = Json.obj("id", id, "versie", Json.str(m, "versie"), "grootte", getal(m, "grootte"), "past", past(m));
            stand(m, id, r);
            lijst.add(r);
        }
        return lijst.isEmpty() ? null : Json.obj("gekozen", Prefs.str(c, GEKOZEN_SPRAAK), "aanrader", Json.str(spraak.get(0), "id"), "modellen", lijst);
    }

    private void stand(Object m, String id, Map<String, Object> r) {
        if (klaar(m)) { r.put("stand", "klaar"); return; }
        if (id.equals(controle)) { r.put("stand", "controle"); r.put("deel", 1); return; }
        long taak = Prefs.num(c, TAAK + id);
        if (taak != 0) try (Cursor q = beheer().query(new DownloadManager.Query().setFilterById(taak))) {
            if (q == null || !q.moveToFirst()) { Prefs.setNum(c, TAAK + id, 0); }
            else {
                int s = q.getInt(q.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                if (s == DownloadManager.STATUS_SUCCESSFUL) { controleer(m, id, taak); r.put("stand", "controle"); r.put("deel", 1); return; }
                if (s == DownloadManager.STATUS_FAILED) mislukt(id, taak, q.getInt(q.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)) == DownloadManager.ERROR_INSUFFICIENT_SPACE
                        ? "Er is te weinig ruimte op je telefoon." : "Het ophalen is mislukt. Probeer het opnieuw.");
                else {
                    r.put("deel", Math.max(0, q.getLong(q.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))) / (double) getal(m, "grootte"));
                    r.put("stand", s == DownloadManager.STATUS_PAUSED && q.getInt(q.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)) == DownloadManager.PAUSED_QUEUED_FOR_WIFI ? "wacht" : "ophalen");
                    return;
                }
            }
        }
        String fout = Prefs.str(c, FOUT + id);
        r.put("stand", fout == null ? "uit" : "fout");
        r.put("fout", fout);
    }

    // ───────── Ophalen, controleren en weghalen ─────────
    private DownloadManager beheer() { return c.getSystemService(DownloadManager.class); }

    private void mislukt(String id, long taak, String tekst) {
        beheer().remove(taak);
        Prefs.setNum(c, TAAK + id, 0);
        Prefs.setStr(c, FOUT + id, tekst);
    }

    /** Kiest een model; staat het er nog niet, dan haalt Android het op. */
    synchronized void ophalen(String id) {
        Object m = model(id);
        if (m == null || reden() != null || !past(m)) return;
        Prefs.setStr(c, keuze(id), id);
        Prefs.setStr(c, FOUT + id, null);
        if (!klaar(m) && Prefs.num(c, TAAK + id) == 0 && !id.equals(controle)) haal(m, id);
        meld();
    }

    private void haal(Object m, String id) {
        File map = c.getExternalFilesDir("ai");
        // Tijdens het controleren staat het bestand er even twee keer.
        if (map == null || map.getUsableSpace() < 2 * getal(m, "grootte") + RUIMTE) { Prefs.setStr(c, FOUT + id, "Er is te weinig ruimte op je telefoon."); return; }
        new File(map, id + ".deel").delete();
        // Geen eigen gegevens in dit verzoek: alleen welk openbaar bestand we willen.
        Uri bron = Uri.parse("https://huggingface.co/" + Json.str(m, "repo") + "/resolve/" + Json.str(m, "commit") + "/" + Json.str(m, "bestand"));
        Prefs.setNum(c, TAAK + id, beheer().enqueue(new DownloadManager.Request(bron).setTitle("Assistent").setDescription(id.startsWith(SPRAAK) ? "Spraakmodel ophalen" : "Taalmodel ophalen")
                .setAllowedOverMetered(Prefs.flag(c, ALLES)).setAllowedOverRoaming(false).setDestinationInExternalFilesDir(c, "ai", id + ".deel")));
    }

    /** Alleen via wifi, of ook mobiel. Wat nog loopt begint opnieuw met de nieuwe keuze. */
    synchronized void wifi(boolean alleen) {
        Prefs.setFlag(c, ALLES, !alleen);
        for (List<Object> l : List.of(modellen, spraak)) for (Object m : l) {
            String id = Json.str(m, "id");
            long taak = Prefs.num(c, TAAK + id);
            if (taak == 0 || id.equals(controle)) continue;
            beheer().remove(taak);
            Prefs.setNum(c, TAAK + id, 0);
            haal(m, id);
        }
        meld();
    }

    /** Kopieert het bestand naar de privémap en berekent onderweg de controlesom: wat we nakijken is dus precies wat we gebruiken. */
    private void controleer(Object m, String id, long taak) {
        if (controle != null) return;
        controle = id;
        nakijken.execute(() -> {
            File deel = new File(c.getExternalFilesDir("ai"), id + ".deel"), doel = bestand(m), tijdelijk = new File(doel.getPath() + ".nieuw");
            String fout = null;
            try {
                if (!doel.getParentFile().isDirectory() && !doel.getParentFile().mkdirs()) throw new IOException("map");
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                try (InputStream in = new FileInputStream(deel); OutputStream uit = new FileOutputStream(tijdelijk)) {
                    byte[] b = new byte[1 << 20];
                    for (int n; (n = in.read(b)) > 0 && id.equals(controle); ) { sha.update(b, 0, n); uit.write(b, 0, n); }
                }
                if (!id.equals(controle)) { /* intussen weggehaald */ }
                else if (!Bytes.hex(sha.digest()).equals(Json.str(m, "sha256"))) fout = "Het opgehaalde model is niet het goede bestand. Probeer het opnieuw.";
                else if (!tijdelijk.renameTo(doel)) throw new IOException("hernoemen");
            } catch (IOException | GeneralSecurityException e) { fout = "Het controleren is mislukt. Is er genoeg ruimte op je telefoon?"; }
            synchronized (this) {
                if (!tijdelijk.delete()) tijdelijk.deleteOnExit();
                if (id.equals(controle)) {
                    beheer().remove(taak); // haalt ook het opgehaalde bestand weg
                    Prefs.setNum(c, TAAK + id, 0);
                    Prefs.setStr(c, FOUT + id, fout);
                }
                controle = null;
            }
            meld();
        });
    }

    synchronized void weg(String id) {
        Object m = model(id);
        if (m == null) return;
        long taak = Prefs.num(c, TAAK + id);
        if (taak != 0) beheer().remove(taak);
        if (id.equals(controle)) controle = "";
        Prefs.setNum(c, TAAK + id, 0);
        Prefs.setStr(c, FOUT + id, null);
        if (id.equals(motorModel)) sluit();
        bestand(m).delete();
        meld();
    }

    private void meld() { melder.accept(Json.obj("type", "aiModel")); }

    // ───────── Antwoorden ─────────
    /** Het gekozen model, of anders een dat er staat. */
    private Object actief() {
        Object g = model(Prefs.str(c, GEKOZEN));
        if (g != null && klaar(g)) return g;
        for (Object m : modellen) if (klaar(m)) return m;
        return null;
    }

    private AiMotor motor() throws IOException {
        Object m = actief();
        if (m == null) throw new IOException("Er staat geen taalmodel op deze telefoon.");
        String id = Json.str(m, "id");
        AiMotor nu = motor;
        if (nu != null && nu.leeft() && id.equals(motorModel)) return nu;
        sluit();
        long vrij = geheugen().availMem / MB, nodig = getal(m, "geheugen");
        if (vrij < nodig) throw new IOException("Er is nu te weinig vrij geheugen. Sluit andere apps of kies een kleiner model.");
        // Iets lagere voorrang dan de app zelf (de motor erft die van deze draad), anders hapert het scherm. Niet zo laag als
        // achtergrondwerk: dan krijgt hij alleen de trage kernen.
        Process.setThreadPriority(5);
        motorModel = id;
        return motor = AiMotor.start(programma(), c.getFilesDir(), bestand(m), Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)), vrij * 10 < nodig * 16);
    }

    /** Eén antwoord; stukjes tekst komen als melding met hetzelfde nummer terug. */
    void vraag(int nr, String json) {
        if (bezig != 0) stop(); // het vorige antwoord hoort bij een scherm dat er niet meer is
        bezig = nr;
        klok.removeCallbacks(rust);
        rekenen.execute(() -> {
            try {
                Map<String, Object> v = Json.parseObject(json);
                List<Object> berichten = Json.listAt(v, "messages");
                if (berichten == null || Json.num(v, "max") == null || Json.num(v, "temp") == null) throw new IOException("Deze vraag klopt niet.");
                if (gestopt != nr) {
                    AiMotor m = motor();
                    if (gestopt != nr) m.vraag(berichten, Json.num(v, "max").intValue(), Json.num(v, "temp").doubleValue(), (t) -> {
                        melder.accept(Json.obj("type", "ai", "nr", nr, "t", t));
                        if (gestopt == nr) m.stop();
                    });
                }
                melder.accept(Json.obj("type", "ai", "nr", nr, "klaar", true));
            } catch (IOException | RuntimeException e) {
                melder.accept(Json.obj("type", "ai", "nr", nr, "fout", e.getMessage() == null ? "Er ging iets mis." : e.getMessage()));
            }
            if (bezig == nr) bezig = 0;
            klok.removeCallbacks(rust);
            klok.postDelayed(rust, RUST);
        });
    }

    // ───────── Verstaan ─────────
    private Object oorModel() {
        Object g = model(Prefs.str(c, GEKOZEN_SPRAAK));
        if (g != null && klaar(g)) return g;
        for (Object m : spraak) if (klaar(m)) return m;
        return null;
    }

    /** Een ingesproken vraag naar tekst, op deze telefoon. De tekst komt als gebeurtenis "spraak" met hetzelfde nummer terug. */
    void versta(int nr, byte[] pcm, String taal) {
        rekenen.execute(() -> {
            try {
                Object m = oorModel();
                if (m == null) throw new IOException("Er staat geen spraakmodel op deze telefoon.");
                long nodig = getal(m, "geheugen");
                // Het taalmodel houdt na een antwoord nog even zijn geheugen vast; praten gaat voor.
                if (geheugen().availMem / MB < nodig && motor != null) { AiMotor oud = motor; motor = null; oud.sluit(); }
                if (geheugen().availMem / MB < nodig) throw new IOException("Er is nu te weinig vrij geheugen om je te verstaan. Sluit andere apps of typ je vraag.");
                Process.setThreadPriority(0);
                String tekst = AiSpraak.versta(oor(), c.getFilesDir(), bestand(m), pcm, taal, Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() - 2)));
                melder.accept(Json.obj("type", "spraak", "nr", nr, "tekst", tekst));
            } catch (IOException | RuntimeException e) {
                melder.accept(Json.obj("type", "spraak", "nr", nr, "fout", e.getMessage() == null ? "Er ging iets mis." : e.getMessage()));
            }
        });
    }

    void stop() {
        gestopt = bezig;
        AiMotor m = motor;
        if (m != null) new Thread(m::stop).start();
    }

    /** Android wil geheugen terug terwijl de app op de achtergrond staat. */
    static synchronized void krap() { if (zelf != null && zelf.bezig == 0) zelf.sluit(); }

    /** Het geheugen vrijgeven: na een paar minuten rust, of als Android erom vraagt. */
    void sluit() {
        AiMotor m = motor;
        motor = null;
        if (m != null) new Thread(m::sluit).start();
    }
}
