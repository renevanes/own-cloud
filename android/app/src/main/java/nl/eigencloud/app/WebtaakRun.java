package nl.eigencloud.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JsResult;
import android.webkit.WebView;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import nl.eigencloud.core.Json;

/**
 * Eén webtaak nadoen op deze telefoon (src/webtaken): op de achtergrond, of in {@link WebtaakActivity} als je meekijkt. Wat er gebeurt staat in
 * {@link WebtaakSpel}; hier zit de pagina, het inloggen en het bewaren in je cloud.
 *
 * De taak komt alleen op websites waar je bij het voordoen op deze telefoon was ({@link FactuurSites#taak}), ook als je cloud iets anders zegt. Je wachtwoord
 * vult hij alleen in op de adressen die je zag toen je het opschreef. Je cloud krijgt de bestanden, wat je wilde bijhouden, en een vast woord over hoe het ging.
 */
final class WebtaakRun implements WebtaakSpel.Pagina, WebtaakSpel.Omgang, WebtaakBlad.Baas {
    /** Wie meekijkt. Alles op de hoofdthread. */
    interface Kijker {
        void zeg(String tekst);
        void stap(int nr, int van);
        /** Een vraag met ja of nee; het antwoord mag maar één keer. */
        void vraag(String tekst, ArrayBlockingQueue<Boolean> antwoord);
        void klaar(String reden, int stap, int nieuw, Map<String, Object> gelezen);
    }

    interface Klaar { void klaar(String reden); }

    /** Er loopt er altijd maar één. */
    static final AtomicReference<WebtaakRun> LOPEND = new AtomicReference<>();

    final String id;
    private final Context c;
    private final CloudApi api;
    private final List<Object> stappen;
    private final List<String> domeinen, nooit;
    private final FactuurSites.Gegevens geheim;
    private final Kijker kijker;
    private final Klaar klaar;
    private final boolean zichtbaar, herstel;
    private final WebtaakBlad blad;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private final AtomicInteger begonnen = new AtomicInteger(), bezig = new AtomicInteger(), binnen = new AtomicInteger(), nieuw = new AtomicInteger();
    private final Map<String, Object> gelezen = Json.obj();
    private final long begin = System.currentTimeMillis();
    private volatile long eind;
    private volatile String mis = "";
    private volatile boolean ja;
    private Thread draad;
    private String inlogger;

    /** Beginnen, op de hoofdthread. {@code zicht} en {@code kijker} zijn null op de achtergrond. Geeft false als er al een loopt. */
    static boolean begin(Context c, CloudApi api, Map<String, Object> taak, WebView zicht, Kijker kijker, Klaar klaar) {
        if (LOPEND.get() != null) return false;
        WebtaakRun r = new WebtaakRun(c, api, taak, zicht, kijker, klaar);
        LOPEND.set(r);
        r.draad = new Thread(r::loop, "eigen-webtaak");
        r.draad.start();
        return true;
    }

    private WebtaakRun(Context c, CloudApi api, Map<String, Object> taak, WebView zicht, Kijker kijker, Klaar klaar) {
        this.c = c;
        this.api = api;
        this.id = Json.str(taak, "id");
        this.stappen = Json.listAt(taak, "stappen");
        List<String> hier = FactuurSites.taak(c, id);
        this.domeinen = WebtaakRegels.gezien(Json.listAt(taak, "domeinen"), hier == null ? List.of() : hier);
        this.nooit = teksten(Json.listAt(taak, "nooit"));
        this.geheim = FactuurSites.inlog(c, id);
        this.kijker = kijker;
        this.klaar = klaar;
        this.zichtbaar = zicht != null;
        this.herstel = Json.truthy(taak.get("herstel")); // een oudere cloud kent dit nog niet
        this.eind = begin + (zichtbaar ? 15 : 9) * 60_000L; // Android geeft een achtergrondtaak ongeveer tien minuten
        this.blad = new WebtaakBlad(c, zicht, Json.truthy(taak.get("breed")), this);
    }

    static List<String> teksten(List<Object> l) {
        List<String> uit = new java.util.ArrayList<>();
        for (Object o : l) uit.add(String.valueOf(o));
        return uit;
    }

    // ───────── De taak ─────────

    private void loop() {
        String reden = "";
        List<Object> lijst = List.of();
        WebtaakSpel spel = null;
        try {
            for (int keer = 0; ; keer++) {
                spel = new WebtaakSpel(this, this);
                try {
                    spel.speel(stappen);
                    break;
                } catch (WebtaakSpel.Mis e) {
                    // Eén keer inloggen en dan opnieuw, zolang er nog niets verstuurd kan zijn.
                    if (keer > 0 || spel.verstuurd || !mis.isEmpty() || !vraagtInlog(e.reden)) throw e;
                    aanmelden();
                    synchronized (gelezen) { gelezen.clear(); }
                }
            }
        } catch (WebtaakSpel.Mis e) {
            reden = e.reden;
            try { if (herstel && mis.isEmpty()) lijst = spel.kandidaten(stappen, reden); } catch (InterruptedException x) { reden = "gestopt"; }
        } catch (InterruptedException e) {
            reden = "gestopt";
        } catch (RuntimeException e) {
            reden = "website";
        }
        einde(mis.isEmpty() || reden.isEmpty() ? reden : mis, spel == null ? 0 : spel.stap, lijst);
    }

    private void einde(String reden, int stap, List<Object> lijst) {
        main.post(() -> blad.sluit(!zichtbaar));
        net.shutdown();
        try { if (!net.awaitTermination(20, TimeUnit.SECONDS)) net.shutdownNow(); } catch (InterruptedException e) { net.shutdownNow(); }
        long nu = System.currentTimeMillis();
        int bij = reden.isEmpty() ? 0 : stap;
        Map<String, Object> wat;
        synchronized (gelezen) { wat = Json.copy(gelezen); }
        Map<String, Object> uit = Json.obj("reden", reden, "stap", bij, "nieuw", nieuw.get(), "begon", begin, "duur", Math.max(0, nu - begin), "door", zichtbaar ? "zelf" : "vanzelf", "gelezen", wat);
        if (!lijst.isEmpty()) uit.put("lijst", lijst);
        try {
            api.sendJson("POST", "/api/webtaken/" + id + "/klaar", uit);
        } catch (IOException e) {
            // De bestanden staan er al; alleen het bericht hoe het ging komt nu niet aan.
        }
        LOPEND.compareAndSet(this, null);
        main.post(() -> {
            if (kijker != null) kijker.klaar(reden, bij, nieuw.get(), wat);
            if (klaar != null) klaar.klaar(reden);
        });
    }

    void stop() {
        if (mis.isEmpty()) mis = "gestopt";
        Thread t = draad;
        if (t != null) t.interrupt();
    }

    private void zeg(String tekst) { if (kijker != null) main.post(() -> kijker.zeg(tekst)); }

    @Override public LocalDate dag() { return LocalDate.now(); }

    @Override public void bij(int stap) { if (kijker != null) main.post(() -> kijker.stap(stap, stappen.size())); }

    @Override public void gelezen(String naam, String waarde) { synchronized (gelezen) { gelezen.put(naam, waarde.length() > 300 ? waarde.substring(0, 300) : waarde); } }

    @Override public Boolean akkoord(String tekst) throws InterruptedException {
        if (kijker == null) return null;
        ArrayBlockingQueue<Boolean> q = new ArrayBlockingQueue<>(1);
        main.post(() -> kijker.vraag(tekst, q));
        long was = System.currentTimeMillis();
        Boolean a = q.poll(5, TimeUnit.MINUTES);
        eind += System.currentTimeMillis() - was; // nadenken telt niet mee
        return Boolean.TRUE.equals(a);
    }

    // ───────── Inloggen ─────────

    private boolean vraagtInlog(String reden) throws InterruptedException {
        if (reden.equals("inloggen")) return true;
        if (!reden.equals("knop") && !reden.equals("veld") && !reden.equals("tekst")) return false;
        // Een inlogpagina die eerst alleen je naam vraagt.
        Map<String, Object> st = WebtaakRegels.kaart(inlog("stand(null)"));
        return Json.truthy(st.get("user")) && WebtaakRegels.inlogAdres(Json.str(st, "url"));
    }

    /** Met je eigen gegevens, als je die opschreef. Anders wacht de app tot je het zelf deed; kijkt er niemand mee, dan stopt de taak. */
    private void aanmelden() throws WebtaakSpel.Mis, InterruptedException {
        boolean zelf = geheim == null || geheim.wachtwoord.isEmpty();
        int pw = 0, user = 0, stil = 0;
        if (zelf && kijker == null) throw new WebtaakSpel.Mis("inloggen");
        for (; ; Thread.sleep(1000)) {
            kan();
            Map<String, Object> st = WebtaakRegels.kaart(inlog("stand(null)"));
            if (st.isEmpty()) continue;
            boolean p = Json.truthy(st.get("pw")), code = Json.truthy(st.get("code")) && !p, u = Json.truthy(st.get("user")) && WebtaakRegels.inlogAdres(Json.str(st, "url"));
            if (!p && !u && !code) {
                if (!blad.laadt && "complete".equals(Json.str(st, "klaar")) && ++stil >= 3) return;
                continue;
            }
            stil = 0;
            String url = adres(), hier = WebtaakRegels.hoortBij(WebtaakRegels.host(url), geheim == null ? List.of() : geheim.domeinen) ? WebtaakRegels.herkomst(url) : null;
            if (!zelf && !code && hier != null && (p ? pw < 2 : user < 3)) {
                zeg("Inloggen…");
                boolean leeg = Json.truthy(st.get("userLeeg")) && !geheim.gebruiker.isEmpty();
                if (p) {
                    if (leeg) invullen("gebruiker", geheim.gebruiker, hier);
                    invullen("wachtwoord", geheim.wachtwoord, hier);
                    inlog("verstuur(\"wachtwoord\",null)");
                    pw++;
                } else {
                    if (leeg) invullen("gebruiker", geheim.gebruiker, hier);
                    inlog("verstuur(\"gebruiker\",null)");
                    user++;
                }
                Thread.sleep(4000);
                continue;
            }
            if (kijker == null) throw new WebtaakSpel.Mis("inloggen");
            zelf = true;
            zeg(code ? "Vul zelf de code in. Daarna gaat het vanzelf verder." : "Log zelf in. Daarna gaat het vanzelf verder.");
        }
    }

    private void invullen(String soort, String waarde, String hier) throws InterruptedException { js(FactuurRegels.vulOp(hier, soort, waarde, "null"), true); }

    /** De inlogrobot van het facturen ophalen: die herkent inlogpagina's. */
    private String inlog(String wat) throws InterruptedException { return js("__fr." + wat, true); }

    private String adres() throws InterruptedException {
        ArrayBlockingQueue<String> q = new ArrayBlockingQueue<>(1);
        main.post(() -> q.offer(String.valueOf(blad.web.getUrl())));
        String s = q.poll(10, TimeUnit.SECONDS);
        return s == null ? "" : s;
    }

    // ───────── De pagina ─────────

    private void kan() throws WebtaakSpel.Mis {
        if (!mis.isEmpty()) throw new WebtaakSpel.Mis(mis);
        if (System.currentTimeMillis() > eind) throw new WebtaakSpel.Mis("tijd");
    }

    private String js(String wat, boolean inloggen) throws InterruptedException {
        if (inloggen && inlogger == null) try { inlogger = WebtaakBlad.lees(c, "facturen-robot.js"); } catch (IOException e) { return ""; }
        ArrayBlockingQueue<String> q = new ArrayBlockingQueue<>(1);
        main.post(() -> blad.js(inloggen ? inlogger + "\n;" + wat : wat, q::offer));
        String s = q.poll(20, TimeUnit.SECONDS);
        return s == null ? "" : s;
    }

    @Override public Map<String, Object> robot(String wat) throws WebtaakSpel.Mis, InterruptedException {
        // Kijken mag nog een keer als de pagina net wisselt; iets doen niet.
        boolean kijkt = wat.matches("(?s)(zoek|stand|staatEr|enterVraagt|lees|cookies|kandidaten)\\(.*");
        for (int keer = 0; ; keer++) {
            kan();
            Map<String, Object> m = WebtaakRegels.kaart(js("__wt." + wat, false));
            kan();
            if (!m.isEmpty()) return m;
            if (!kijkt || keer >= 20) throw new WebtaakSpel.Mis("website");
            Thread.sleep(500);
        }
    }

    @Override public void ga(String adres) throws WebtaakSpel.Mis, InterruptedException {
        kan();
        main.post(() -> blad.laad(adres));
        for (int i = 0; i < 180 && (i == 0 || blad.laadt); i++) { Thread.sleep(250); kan(); }
    }

    @Override public Map<String, Object> rust() throws WebtaakSpel.Mis, InterruptedException {
        long tot = System.currentTimeMillis() + 15_000;
        for (int stil = 0, vorig = -1; ; Thread.sleep(250)) {
            Map<String, Object> s = robot("stand()");
            Number n = Json.num(s, "maat");
            int maat = n == null ? 0 : n.intValue();
            stil = !blad.laadt && Json.truthy(s.get("klaar")) && maat == vorig ? stil + 1 : 0;
            vorig = maat;
            if (stil >= 2 || System.currentTimeMillis() > tot) return s;
        }
    }

    @Override public void ja(boolean mag) { ja = mag; }

    @Override public int begonnen() { return begonnen.get(); }

    @Override public int binnen() { return binnen.get(); }

    @Override public boolean haaltOp() { return bezig.get() > 0; }

    @Override public String mag(String url) { return WebtaakRegels.mag(url, domeinen, nooit); }

    @Override public void stuk(String reden) { if (mis.isEmpty()) mis = reden; }

    @Override public boolean bevestig(JsResult r) { if (ja) r.confirm(); else r.cancel(); return true; }

    // ───────── Bestanden ─────────

    @Override public void download(String url, String disposition, String mime) {
        if (url == null || net.isShutdown()) return;
        begonnen.incrementAndGet();
        bezig.incrementAndGet();
        if (url.startsWith("blob:") || url.startsWith("data:")) { // komt terug bij bestand(…)
            blad.js(WebtaakRegels.roep("__wv.bestand", url, FactuurRegels.naamUit(disposition)), null);
            return;
        }
        String van = blad.web.getUrl();
        net.execute(() -> werk(doel -> WebtaakRegels.haal(url, disposition, mime, van, blad.agent, new FactuurRegels.Bron() {
            private final CookieManager cm = CookieManager.getInstance();
            @Override public HttpURLConnection open(String u) throws IOException { return (HttpURLConnection) new URL(u).openConnection(); }
            @Override public String cookie(String u) { return cm.getCookie(u); }
            @Override public void zetCookie(String u, String waarde) { cm.setCookie(u, waarde); }
            @Override public boolean neem(byte[] data, String naam) { return false; }
        }, doel)));
    }

    @Override public void bestand(String dataUrl, String naam) {
        if (net.isShutdown() || bezig.get() == 0) return;
        if (dataUrl.equals("groot")) { mis = "groot"; return; }
        net.execute(() -> werk(doel -> {
            int komma = dataUrl.indexOf(',');
            if (komma < 0 || !dataUrl.startsWith("data:")) return null;
            String kop = dataUrl.substring(5, komma);
            byte[] b = kop.endsWith(";base64") ? Base64.decode(dataUrl.substring(komma + 1), Base64.DEFAULT) : java.net.URLDecoder.decode(dataUrl.substring(komma + 1).replace("+", "%2B"), "UTF-8").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            if (b.length == 0) return null;
            try (OutputStream uit = new FileOutputStream(doel)) { uit.write(b); }
            return WebtaakRegels.naamBij(naam, WebtaakRegels.soortVan(b, kop.split(";")[0]));
        }));
    }

    private interface Haal { String naar(File doel) throws IOException; }

    /** Eerst op de telefoon, dan meteen naar je cloud: stopt het halverwege, dan is wat er was binnen. */
    private void werk(Haal haal) {
        File doel = null;
        try {
            doel = File.createTempFile("webtaak", null, c.getCacheDir());
            String naam = haal.naar(doel);
            if (naam == null) return;
            try (InputStream in = new FileInputStream(doel)) {
                Map<String, Object> r = api.uploadBestand("/api/webtaken/" + id + "/bestand", naam, in, doel.length());
                if (Json.truthy(r.get("nieuw"))) nieuw.incrementAndGet();
                binnen.incrementAndGet();
            } catch (IOException e) {
                stuk("deels"); // de website gaf het wel, maar het kwam niet in je cloud
            }
        } catch (WebtaakRegels.TeGroot e) {
            stuk("groot");
        } catch (IOException | RuntimeException e) {
            // telt als niet gekomen; WebtaakSpel zegt welke stap het was
        } finally {
            if (doel != null && !doel.delete()) doel.deleteOnExit();
            bezig.decrementAndGet();
        }
    }
}
