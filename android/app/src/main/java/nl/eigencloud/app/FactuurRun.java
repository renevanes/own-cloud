package nl.eigencloud.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Eén keer facturen ophalen bij één website: inloggen, naar de facturen, de downloadknoppen langs, en elke pdf naar je cloud
 * (src/inkoop/websites.ts). Onzichtbaar op de achtergrond, of in {@link FactuurActivity} als je meekijkt. De robot in de pagina
 * (assets/facturen-robot.js) kijkt en klikt; hier staat wat er moet gebeuren. Overgenomen uit René Tools.
 *
 * Je wachtwoord wordt alleen ingevuld op de domeinen die je zag toen je het opschreef ({@link FactuurSites}), ook als je cloud iets
 * anders zegt. Je cloud krijgt alleen de pdf's en een vast woord over hoe het ging, nooit tekst van de website.
 */
final class FactuurRun {
    /** {@code reden} is leeg als alles binnen is; anders een van de vaste woorden uit websites.ts. */
    interface Klaar { void klaar(String reden, int nieuw); }

    /** Er loopt er altijd maar één. */
    static final AtomicReference<FactuurRun> LOPEND = new AtomicReference<>();
    private static volatile String robot;

    private enum Fase { LADEN, INLOG, NAAR, ZOEK, DOWNLOAD, AFRONDEN, KLAAR }

    private final Context c;
    private final CloudApi api;
    private final Map<String, Object> site;
    final String id;
    private final FactuurSites.Gegevens geheim;
    private final List<String> domeinen;
    private final boolean zichtbaar;
    private final WebView web;
    private final Klaar klaar;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService net = Executors.newFixedThreadPool(2);
    private final List<WebView> kinderen = new ArrayList<>();
    private final Set<String> opgehaald = new HashSet<>(), pdfs = new HashSet<>();
    private final Set<String> gedaan = Collections.synchronizedSet(new HashSet<>());
    private final Map<Integer, String> knopVan = new ConcurrentHashMap<>();
    private final AtomicInteger bezig = new AtomicInteger(), nieuw = new AtomicInteger(), mis = new AtomicInteger();
    private final FactuurLijst lijst;
    private final long start = System.currentTimeMillis(), maxDuur;
    /** Alleen onze robot kent dit; andere scripts op de pagina kunnen zich dus niet voor hem uitgeven. */
    private final String sleutel = Bytes.hex(Bytes.random(16));
    private final String cfg;
    private String agent = "", lijstUrl;
    private volatile String pagina = "";
    private volatile Fase fase = Fase.LADEN;
    private volatile boolean gestopt;
    private volatile String stand = "";
    private boolean geladen, codeBezig, zelf, naarGeladen, lijstBegonnen, onthouden, tweede, zeker;
    /** Hij stopt hiermee, en kijkt alleen nog even hoe de knoppen heten. */
    private String eindigt;
    /** Je bent binnen geweest: dan hoeft deze telefoon er niet opnieuw naar te vragen. */
    volatile boolean ingelogd;
    /** Waar je zelf aan het inloggen was. Zolang je daar nog bent, wachten we langer (een code, een controle of je een mens bent). */
    private String inlogHost = "";
    private final FactuurVerslag verslag = new FactuurVerslag();
    private int pwPogingen, userPogingen, codePogingen, inlogKlikken, stil, menuPogingen, terug, gekeken;
    private long codeSinds, wachtTot, knopSinds, afrondenSinds;

    private FactuurRun(Context c, CloudApi api, Map<String, Object> site, FactuurSites.Gegevens geheim, WebView zicht, Klaar klaar) {
        this.c = c.getApplicationContext();
        this.api = api;
        this.site = site;
        this.id = Json.str(site, "id");
        this.geheim = geheim;
        List<String> mag = new ArrayList<>();
        // Alleen wat je cloud nu zegt én wat je zelf zag bij het opschrijven van je wachtwoord.
        for (Object d : Json.listAt(site, "alleDomeinen")) if (d instanceof String && (geheim == null || geheim.domeinen.contains(d))) mag.add((String) d);
        this.domeinen = mag;
        WebtaakBlad.proef(this.c);
        this.cfg = Json.stringify(Json.obj("domeinen", new ArrayList<Object>(mag), "proef", WebtaakRegels.proef));
        this.zichtbaar = zicht != null;
        this.web = zicht != null ? zicht : new WebView(Clouds.telefoon(this.c));
        this.klaar = klaar;
        this.maxDuur = (zichtbaar ? 15 : 9) * 60_000L;
        Set<String> gehad = new HashSet<>();
        for (Object s : Json.listAt(site, "gehad")) gehad.add(String.valueOf(s));
        Number max = Json.num(site, "max");
        this.lijst = new FactuurLijst(max == null ? 50 : max.intValue(), gehad, Json.truthy(site.get("volledig")), start);
    }

    /** Beginnen, op de hoofdthread. {@code false}: er loopt er al een. */
    static boolean begin(Context c, CloudApi api, Map<String, Object> site, FactuurSites.Gegevens geheim, WebView zicht, Klaar klaar) {
        if (LOPEND.get() != null) return false;
        FactuurRun r = new FactuurRun(c, api, site, geheim, zicht, klaar);
        LOPEND.set(r);
        r.begin();
        return true;
    }

    String stand() { return Taal.t(c, stand); }

    /** Je bent zelf aan het inloggen: dan kun je zeggen dat het klaar is. */
    boolean wachtOpJou() { return zelf && fase == Fase.INLOG; }

    void ikBenIngelogd() { if (wachtOpJou()) { zeker = true; binnen(); wachtTot = 0; } }

    List<String> domeinen() { return domeinen; }

    String verslag() { return verslag.tekst(BuildConfig.VERSION_NAME); }

    @SuppressLint("SetJavaScriptEnabled")
    private void begin() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);
        if (!zichtbaar) web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        // Als gewone browser: sommige inlogpagina's weigeren een venster in een app.
        agent = s.getUserAgentString().replace("; wv)", ")").replaceAll("Version/[0-9.]+ ", "");
        s.setUserAgentString(agent);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, ua, disposition, mime, length) -> opDownload(url, disposition));
        web.addJavascriptInterface(new Brug(), "FrBrug");
        if (!zichtbaar) { // een vaste maat, anders tekenen sommige websites niets
            web.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(2200, View.MeasureSpec.EXACTLY));
            web.layout(0, 0, 1080, 2200);
            web.onResume();
            web.resumeTimers();
        }
        stand = "Website openen…";
        web.loadUrl(tekst("adres"));
        main.postDelayed(this::tik, 3000);
        main.postDelayed(() -> einde("website"), maxDuur + 60_000L); // ook als de pagina nooit meer antwoordt
    }

    private String tekst(String naam) { String s = Json.str(site, naam); return s == null ? "" : s; }

    // ───────── De beslissingen ─────────

    private void tik() {
        if (fase == Fase.KLAAR || eindigt != null) return;
        long nu = System.currentTimeMillis();
        if (gestopt) { einde("gestopt"); return; }
        pagina = web.getUrl() == null ? "" : web.getUrl();
        if (nu - start > maxDuur) { einde("tijd"); return; }
        if (fase == Fase.DOWNLOAD) { volgendeKnop(); return; }
        if (fase == Fase.AFRONDEN) { afronden(); return; }
        if (nu < wachtTot || codeBezig) { straks(1000); return; }
        js("__fr.stand(" + cfg + ")", this::opStand);
    }

    private void straks(long ms) { if (fase != Fase.KLAAR) main.postDelayed(this::tik, ms); }

    private static Map<String, Object> kaart(String json) {
        try { Map<String, Object> m = Json.asMap(Json.parse(json)); return m == null ? Json.obj() : m; } catch (RuntimeException e) { return Json.obj(); }
    }

    private void opStand(String antwoord) {
        if (fase == Fase.KLAAR) return;
        Map<String, Object> st = kaart(antwoord);
        if (!st.containsKey("url")) { straks(1500); return; } // de pagina is er nog niet
        verslag.pagina(web.getUrl(), st);
        if (fase == Fase.LADEN && (geladen || "complete".equals(Json.str(st, "klaar")))) fase = Fase.INLOG;
        if (fase == Fase.INLOG) inlog(st);
        else if (fase == Fase.NAAR) naar(st);
        else if (fase == Fase.ZOEK) { zoek(); return; } // regelt zelf wanneer het verder gaat
        straks(2000);
    }

    private static boolean waar(Map<String, Object> st, String naam) { return Json.truthy(st.get(naam)); }

    /**
     * Vlak voor het invullen: staat het venster zelf (niet wat de pagina zegt) nog op een website van de leverancier? Een code kan
     * minuten later komen, en dan ben je misschien al ergens anders.
     */
    private String hierVeilig() {
        String u = web.getUrl();
        if (FactuurRegels.eigenSite(u, domeinen)) return u;
        zelfDoen("domein");
        return null;
    }

    private void vul(String soort, String waarde, String hier) {
        js(FactuurRegels.vulJs(soort, waarde, cfg, hier), r -> {
            if (fase == Fase.KLAAR) return;
            if (FactuurRegels.ANDERE.equals(r)) zelfDoen("domein");
            else js("__fr.verstuur(" + FactuurRegels.js(soort) + "," + cfg + ")", null);
        });
    }

    private void inlog(Map<String, Object> st) {
        long nu = System.currentTimeMillis();
        boolean pw = waar(st, "pw"), user = waar(st, "user"), code = waar(st, "code");
        // Ook als je de code zelf intypt: dan vraagt de website er de volgende keer minder vaak om.
        if (code && !pw && !onthouden && FactuurRegels.eigenSite(web.getUrl(), domeinen)) { onthouden = true;
            js("__fr.onthoud(" + cfg + ")", n -> {
                verslag.vinkjes(n);
                if (zelf && n.matches("[1-9]\\d*")) stand = "Vul zelf de code in. Het vinkje om dit apparaat te onthouden staat aan, dan vraagt de website er minder vaak om.";
            });
        }
        if ((pw || user || code) && zelf) { stil = 0; inlogHost = WebtaakRegels.host(web.getUrl()); return; } // jij bent bezig
        if ((pw || user || code) && !FactuurRegels.eigenSite(web.getUrl(), domeinen)) { zelfDoen("domein"); return; }
        if (code && !pw) { stil = 0; code(nu); return; }
        if (pw || user) {
            stil = 0;
            if (geheim == null || pw && geheim.wachtwoord.isEmpty() || !pw && geheim.gebruiker.isEmpty()) { zelfDoen("gegevens"); return; }
            if (pw ? pwPogingen >= 2 : userPogingen >= 3) { zelfDoen("geweigerd"); return; }
            String hier = hierVeilig();
            if (hier == null) return;
            if (pw) {
                if (user && waar(st, "userLeeg") && !geheim.gebruiker.isEmpty()) js(FactuurRegels.vulJs("gebruiker", geheim.gebruiker, cfg, hier), null);
                vul("wachtwoord", geheim.wachtwoord, hier);
                codeSinds = nu;
                pwPogingen++;
            } else {
                if (waar(st, "userLeeg")) vul("gebruiker", geheim.gebruiker, hier);
                else js("__fr.verstuur(\"gebruiker\"," + cfg + ")", null);
                userPogingen++;
            }
            stand = "Inloggen…";
            wachtTot = nu + 6000;
            return;
        }
        // Geen velden: een startpagina met een inlogknop, of je bent al binnen.
        if (!waar(st, "uit") && waar(st, "knop") && inlogKlikken < 2 && pwPogingen == 0) {
            js("__fr.inlogKnop()", null);
            inlogKlikken++;
            stand = "Naar de inlogpagina…";
            wachtTot = nu + 5000;
            return;
        }
        if (!"complete".equals(Json.str(st, "klaar"))) return;
        if (++stil >= (waar(st, "uit") ? 1 : zelf && WebtaakRegels.host(web.getUrl()).equals(inlogHost) ? 8 : 2)) binnen();
    }

    private void binnen() {
        fase = Fase.NAAR;
        stil = 0;
        zelf = false;
        ingelogd = true;
        stand = "Ingelogd. Naar de facturen…";
    }

    private void code(long nu) {
        if (!"mail".equals(tekst("code"))) { zelfDoen("code"); return; }
        if (codePogingen >= 2) { zelfDoen("code"); return; }
        codeBezig = true;
        codePogingen++;
        stand = "Wachten op de code in je mail…";
        long sinds = codeSinds > 0 ? codeSinds - 30_000L : nu - 120_000L;
        new Thread(() -> {
            String gevonden = null;
            for (int i = 0; i < 30 && gevonden == null && !gestopt; i++) {
                try {
                    gevonden = Json.str(api.getJson("/api/inkoop-websites/" + id + "/code?sinds=" + sinds), "code");
                    if (gevonden == null) Thread.sleep(5000);
                } catch (IOException e) {
                    // even geen verbinding: de volgende keer weer
                    try { Thread.sleep(5000); } catch (InterruptedException x) { break; }
                } catch (InterruptedException e) { break; }
            }
            String cijfers = gevonden;
            main.post(() -> {
                codeBezig = false;
                codeSinds = System.currentTimeMillis();
                if (fase == Fase.KLAAR) return;
                if (cijfers == null) { zelfDoen("code"); return; }
                String hier = hierVeilig();
                if (hier == null) return;
                stand = "Code invullen…";
                vul("code", cijfers, hier);
                wachtTot = System.currentTimeMillis() + 5000;
            });
        }, "eigen-factuurcode").start();
    }

    /** Verder kan alleen iemand die kijkt. Kijk je mee, dan wachten we op je. */
    private void zelfDoen(String reden) {
        if (!zichtbaar) { einde(reden); return; }
        if (zelf) return;
        zelf = true;
        stand = "domein".equals(reden) ? "Deze pagina hoort niet bij de website die je opgaf. Log zelf in als je hem vertrouwt." : "code".equals(reden) ? "Vul zelf de code in. Daarna gaat het vanzelf verder." : "Log zelf in. Daarna gaat het vanzelf verder.";
    }

    private void naar(Map<String, Object> st) {
        long nu = System.currentTimeMillis();
        if ((waar(st, "pw") || waar(st, "user") && !zeker) && pwPogingen < 2) { fase = Fase.INLOG; naarGeladen = false; return; } // toch uitgelogd
        String url = tekst("facturen");
        if (!url.isEmpty()) {
            if (!naarGeladen) { naarGeladen = true; web.loadUrl(url); wachtTot = nu + 6000; return; }
            // Staat er nog niets, dan laadt de lijst nog of zit hij achter een tabblad op deze pagina.
            js("__fr.tel(" + FactuurRegels.js(tekst("knoppen")) + ")", n -> {
                if (fase != Fase.NAAR) return;
                if (!n.isEmpty() && !"0".equals(n)) { fase = Fase.ZOEK; return; }
                if (++menuPogingen > 3) naarMenu(true);
            });
            return;
        }
        naarMenu(false);
    }

    private void naarMenu(boolean opPagina) {
        js("__fr.menu(" + FactuurRegels.js(tekst("menu")) + ")", r -> {
            if (fase != Fase.NAAR) return;
            verslag.menu(!r.isEmpty());
            if (r.isEmpty()) {
                if (++menuPogingen < 5 && !opPagina) return;
                // Geen menu, maar misschien staan de facturen al op deze pagina.
                js("__fr.tel(" + FactuurRegels.js(tekst("knoppen")) + ")", n -> { if (fase != Fase.NAAR) return; if (opPagina || !n.isEmpty() && !"0".equals(n)) fase = Fase.ZOEK; else einde("menu"); });
                return;
            }
            fase = Fase.ZOEK;
            wachtTot = System.currentTimeMillis() + 6000;
        });
    }

    private String lijstArgs() { return FactuurRegels.js(tekst("knoppen")) + "," + FactuurRegels.js(tekst("meer")); }

    private void lijstFout() { einde("limiet".equals(lijst.fout) ? "maximum" : "lijst"); }

    private void zoek() {
        if (!lijstBegonnen) { lijstBegonnen = true; lijst.wacht(System.currentTimeMillis()); }
        js("__fr.lijst(" + lijstArgs() + ")", r -> {
            if (fase != Fase.ZOEK) return;
            Map<String, Object> s = kaart(r);
            FactuurLijst.Stap stap = lijst.bekijk(s, System.currentTimeMillis());
            verslag.lijst(web.getUrl(), s);
            switch (stap) {
                case WACHT:
                    stand = "Wachten tot de lijst er is…";
                    straks(1000);
                    return;
                case FOUT:
                    lijstFout();
                    return;
                case KLAAR:
                    fase = Fase.AFRONDEN;
                    afrondenSinds = System.currentTimeMillis();
                    straks(300);
                    return;
                case MEER:
                case VOLGENDE:
                    String kenmerk = Json.str(s, "kenmerk");
                    js("__fr.verderLijst(" + lijstArgs() + "," + FactuurRegels.js(kenmerk) + "," + FactuurRegels.js(stap == FactuurLijst.Stap.MEER ? "meer" : "volgende") + ")", v -> {
                        if (fase != Fase.ZOEK) return;
                        if (!"ok".equals(v)) { lijst.fout = "gewijzigd"; lijstFout(); return; }
                        lijst.geklikt(stap, kenmerk, System.currentTimeMillis());
                        if (!lijst.herstellen) lijst.volgendeLijst();
                        straks(1000);
                    });
                    return;
                default:
                    lijstUrl = web.getUrl();
                    knopSinds = 0;
                    fase = Fase.DOWNLOAD;
                    straks(200);
            }
        });
    }

    private void volgendeKnop() {
        long nu = System.currentTimeMillis();
        if (knopSinds > 0) { // wat leverde de vorige klik op?
            // De knop opende een pagina over één factuur: daar staat de echte downloadknop.
            if (!lijst.ontvangen() && !tweede && bezig.get() == 0 && nu - knopSinds > 3000 && lijstUrl != null && !lijstUrl.equals(web.getUrl()) && FactuurRegels.eigenSite(web.getUrl(), domeinen)) {
                tweede = true;
                knopSinds = nu;
                js("__fr.eerste(" + FactuurRegels.js(tekst("knoppen")) + "," + lijst.downloadToken + ")", v -> {
                    verslag.factuurpagina(web.getUrl(), v);
                    if ("geen".equals(v) && ++gekeken < 5) tweede = false; // die pagina laadt misschien nog
                });
                straks(800);
                return;
            }
            if (!lijst.ontvangen() && (bezig.get() > 0 || nu - knopSinds < 30_000)) { straks(500); return; }
            if (!lijst.ontvangen()) mis.incrementAndGet();
            knopSinds = 0;
            lijst.index++;
        }
        // Eerst terug naar de lijst, ook na de laatste knop van een pagina.
        String hier = web.getUrl();
        if (lijstUrl != null && hier != null && !hier.equals(lijstUrl)) {
            if (++terug > 2 * lijst.max + 20) { lijst.fout = "herstel"; lijstFout(); return; }
            if (web.canGoBack()) web.goBack(); else web.loadUrl(lijstUrl);
            lijst.herstel(nu);
            fase = Fase.ZOEK;
            wachtTot = nu + 3000;
            straks(1000);
            return;
        }
        if (bezig.get() > 0) { straks(500); return; }
        lijst.slaBekendeOver();
        if (lijst.index >= lijst.knoppen.size()) { lijst.paginaKlaar(nu); fase = Fase.ZOEK; straks(300); return; }
        if (!lijst.beginKnop()) { lijstFout(); return; }
        Object knop = lijst.knoppen.get(lijst.index);
        String sl = FactuurLijst.sleutel(knop), href = Json.str(knop, "href");
        knopVan.put(lijst.downloadToken, sl);
        stand = "Factuur " + lijst.aantal + " ophalen…";
        if (href != null && !href.isEmpty()) {
            if (FactuurRegels.eigenSite(href, domeinen) || FactuurRegels.stripePdf(href) != null) haal(href, null, lijstUrl, lijst.downloadToken); else mis.incrementAndGet();
            lijst.index++;
            straks(300);
            return;
        }
        knopSinds = nu;
        tweede = false;
        gekeken = 0;
        Number i = Json.num(knop, "i");
        js("__fr.klik(" + (i == null ? -1 : i.intValue()) + "," + FactuurRegels.js(sl) + "," + lijst.downloadToken + ")", v -> {
            if (fase != Fase.DOWNLOAD) return;
            if (!"ok".equals(v)) { lijst.fout = "gewijzigd"; lijstFout(); return; }
            straks(800);
        });
    }

    private void afronden() {
        if (bezig.get() > 0 && System.currentTimeMillis() - afrondenSinds < 90_000) { stand = "Nog even bewaren…"; straks(700); return; }
        einde(mis.get() == 0 && bezig.get() == 0 ? "" : pdfs.isEmpty() ? "geen-pdf" : "deels");
    }

    // ───────── Pdf's opvangen ─────────

    private void opDownload(String url, String disposition) {
        if (url == null || fase == Fase.KLAAR) return;
        if (url.startsWith("blob:") || url.startsWith("data:")) { js("__fr.blob(" + FactuurRegels.js(url) + "," + FactuurRegels.js(FactuurRegels.naamUit(disposition)) + ")", null); return; }
        String van = web.getUrl();
        js("__fr.downloadToken(" + FactuurRegels.js(url) + ")", r -> {
            int token;
            try { token = (int) Double.parseDouble(r); } catch (NumberFormatException e) { token = lijst.downloadToken; }
            haal(url, disposition, van, token);
        });
    }

    private void haal(String url, String disposition, String van, int token) {
        synchronized (opgehaald) { if (!opgehaald.add(url)) return; }
        werk(token, () -> FactuurRegels.haal(url, disposition, van, agent, new FactuurRegels.Bron() {
            private final CookieManager cm = CookieManager.getInstance();
            @Override public HttpURLConnection open(String u) throws IOException { return (HttpURLConnection) new URL(u).openConnection(); }
            @Override public String cookie(String u) { return cm.getCookie(u); }
            @Override public void zetCookie(String u, String waarde) { cm.setCookie(u, waarde); }
            @Override public boolean neem(byte[] data, String naam) { return bewaar(data, naam); }
        }));
    }

    private interface Taak { boolean doe() throws IOException; }

    private static boolean probeer(Taak t) { try { return t.doe(); } catch (IOException | RuntimeException e) { return false; } } // telt als mislukt

    private void werk(int token, Taak t) {
        if (net.isShutdown()) return;
        bezig.incrementAndGet();
        net.execute(() -> {
            boolean ok = probeer(t);
            String sl = knopVan.get(token);
            if (ok && sl != null && !sl.isEmpty()) gedaan.add(sl);
            if (!ok) mis.incrementAndGet();
            main.post(() -> verslag.download(ok));
            lijst.resultaat(token);
            bezig.decrementAndGet();
        });
    }

    /** Meteen naar je cloud: stopt het halverwege, dan is wat er was binnen. */
    private boolean bewaar(byte[] data, String naam) {
        if (!FactuurRegels.isPdf(data)) return false;
        String sha = Bytes.sha256Hex(data);
        synchronized (pdfs) { if (pdfs.contains(sha)) return true; }
        try {
            Map<String, Object> r = api.uploadPdf("/api/inkoop-websites/" + id + "/pdf", naam.isEmpty() ? "factuur.pdf" : naam, new ByteArrayInputStream(data), data.length);
            synchronized (pdfs) { if (pdfs.add(sha) && Json.truthy(r.get("nieuw"))) nieuw.incrementAndGet(); }
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    // ───────── Klaar ─────────

    void stop() { gestopt = true; main.post(() -> { if (eindigt != null) einde(eindigt); else tik(); }); }

    private void einde(String reden) {
        if (fase == Fase.KLAAR) return;
        if (zichtbaar && !reden.isEmpty() && !"gestopt".equals(reden) && eindigt == null) { // eerst nog kijken hoe de knoppen hier heten
            eindigt = reden;
            js("__fr.wat()", knoppen -> { verslag.gestopt(reden, lijst.fout, web.getUrl(), knoppen); einde(reden); });
            main.postDelayed(() -> einde(reden), 3000);
            return;
        }
        fase = Fase.KLAAR;
        gestopt = true;
        main.removeCallbacksAndMessages(null);
        CookieManager.getInstance().flush();
        for (WebView k : kinderen) k.destroy();
        kinderen.clear();
        web.removeJavascriptInterface("FrBrug");
        if (!zichtbaar) { web.stopLoading(); web.destroy(); }
        net.shutdown();
        new Thread(() -> {
            try { net.awaitTermination(60, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            List<Object> klaarGezet;
            synchronized (gedaan) { klaarGezet = new ArrayList<>(gedaan); }
            try {
                api.sendJson("POST", "/api/inkoop-websites/" + id + "/klaar", Json.obj("reden", reden, "nieuw", nieuw.get(), "gehad", klaarGezet, "volledig", reden.isEmpty() && lijst.volledig));
            } catch (IOException e) {
                // De pdf's staan er al; alleen het bericht hoe het ging komt nu niet aan.
            }
            LOPEND.compareAndSet(this, null);
            main.post(() -> klaar.klaar(reden, nieuw.get()));
        }, "eigen-facturen-klaar").start();
    }

    // ───────── De pagina ─────────

    private static String robot(Context c) {
        if (robot == null) try (InputStream in = c.getAssets().open("facturen-robot.js")) { robot = new String(Bytes.readAll(in), StandardCharsets.UTF_8); } catch (IOException e) { return ""; }
        return robot;
    }

    private void js(String wat, ValueCallback<String> daarna) {
        if (fase == Fase.KLAAR) return;
        web.evaluateJavascript(robot(c).replace("__SLEUTEL__", sleutel).replace("__DOWNLOAD_TOKEN__", String.valueOf(lijst.downloadToken)) + "\n;" + wat, v -> { if (daarna != null) daarna.onReceiveValue(waarde(v)); });
    }

    /** Wat evaluateJavascript teruggeeft is json; hier alleen de tekst of het getal. */
    static String waarde(String v) {
        if (v == null || v.isEmpty() || v.equals("null")) return "";
        if (!v.startsWith("\"")) return v;
        try { return String.valueOf(Json.parse(v)); } catch (RuntimeException e) { return ""; }
    }

    private final class Client extends WebViewClient {
        @Override public void onPageStarted(WebView v, String url, Bitmap icoon) { js("0", null); }

        @Override public void onPageFinished(WebView v, String url) { geladen = true; js("0", null); }

        /** Geen andere apps openen en geen onversleutelde pagina's. */
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String u = r.getUrl().toString();
            if (fase == Fase.DOWNLOAD && r.isForMainFrame() && FactuurRegels.stripePdf(u) != null) { opDownload(u, null); return true; } // de pdf zelf, zonder die pagina
            return !"https".equalsIgnoreCase(r.getUrl().getScheme()) && WebtaakRegels.host(u).isEmpty();
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            eindigt = "website"; // aan deze pagina is niets meer te vragen
            einde("website");
            if (zichtbaar && v.getParent() instanceof ViewGroup) { ((ViewGroup) v.getParent()).removeView(v); v.destroy(); }
            return true; // anders stopt de hele app
        }
    }

    /** Een nieuw venster is vaak de pdf zelf: het adres opvangen en het venster weer sluiten. */
    private final class Chrome extends WebChromeClient {
        @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean gebaar, Message msg) {
            if (fase == Fase.KLAAR) return false;
            WebView kind = new WebView(c);
            kinderen.add(kind);
            kind.getSettings().setAllowFileAccess(false);
            kind.getSettings().setAllowContentAccess(false);
            kind.setWebViewClient(new Kind());
            kind.setDownloadListener((url, ua, disposition, mime, length) -> { opDownload(url, disposition); sluit(kind); });
            ((WebView.WebViewTransport) msg.obj).setWebView(kind);
            msg.sendToTarget();
            main.postDelayed(() -> sluit(kind), 30_000);
            return true;
        }

        @Override public boolean onJsAlert(WebView v, String url, String m, JsResult r) { r.confirm(); return true; }

        @Override public boolean onJsConfirm(WebView v, String url, String m, JsResult r) { if (zelf) return false; r.cancel(); return true; }

        @Override public boolean onJsPrompt(WebView v, String url, String m, String d, JsPromptResult r) { r.cancel(); return true; }

        @Override public boolean onJsBeforeUnload(WebView v, String url, String m, JsResult r) { r.confirm(); return true; }
    }

    private void sluit(WebView kind) { main.post(() -> { if (kinderen.remove(kind)) kind.destroy(); }); }

    private final class Kind extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { vang(v, r.getUrl().toString()); return true; }

        @Override public void onPageStarted(WebView v, String url, Bitmap icoon) { if (url != null && !url.startsWith("about:")) { v.stopLoading(); vang(v, url); } }

        private void vang(WebView v, String url) { opDownload(url, null); sluit(v); }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { sluit(v); return true; }
    }

    /** Alleen voor de robot: pdf's die de pagina zelf maakt. */
    private final class Brug {
        @JavascriptInterface
        public void blob(String wie, String dataUrl, String naam, int token) {
            if (dataUrl == null || !sleutel.equals(wie) || fase.compareTo(Fase.ZOEK) < 0 || fase == Fase.KLAAR || !FactuurRegels.eigenSite(pagina, domeinen)) return;
            int komma = dataUrl.indexOf(',');
            werk(token, () -> komma > 0 && dataUrl.length() < FactuurRegels.MAX_PDF * 3 / 2 && dataUrl.substring(0, komma).contains(";base64")
                    && bewaar(Base64.decode(dataUrl.substring(komma + 1), Base64.DEFAULT), naam == null ? "" : FactuurRegels.schoon(naam)));
        }
    }
}
