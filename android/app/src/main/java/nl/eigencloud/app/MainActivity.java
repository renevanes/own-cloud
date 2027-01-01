package nl.eigencloud.app;

import android.Manifest;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.Settings;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Json;

/**
 * Je eigen cloud als app: mail, agenda en foto's (dezelfde schermen als in de browser), plus wat alleen een
 * app kan: automatische foto-back-up, je agenda in de agenda-app van de telefoon, meldingen en delen.
 */
public final class MainActivity extends Scherm {
    static final String EXTRA_HASH = "hash";
    /** Bij welke cloud een melding hoort ({@link Clouds}). */
    static final String EXTRA_CLOUD = "cloud";
    private static final int REQ_FILES = 1, REQ_PERMS = 2, REQ_CAMERA = 3, REQ_KOPIE = 4;

    private WebView web;
    private WebView vel; // vasthouden tot het afdrukken klaar is
    private final Handler main = new Handler(Looper.getMainLooper());
    private Voorlezer voorlezer;
    private ValueCallback<Uri[]> fileCallback;
    /** Waar de camera de foto neerzet, zolang hij open is. */
    private Uri cameraFoto;
    /** Meteen al onze eigen pagina: die kan de brug aanroepen voordat onPageStarted langs is, en dan bleef het scherm op "Laden…" staan. */
    private volatile String currentUrl = Assets.ORIGIN + "/start.html";
    private String pendingFlag;
    /** Zolang je cloud nog laadt: dezelfde foto en groet als op het slot, in plaats van een leeg vlak. Weg zodra de pagina een scherm laat zien, en hoe dan ook na twaalf tellen. */
    Voorkant voorhang;
    /** Staat er al een scherm? Elke versie van de cloud kan dit beantwoorden: het zijn de drie delen van zijn pagina. */
    private static final String TE_ZIEN = "document.readyState!=='loading'&&(location.host==='appassets.androidplatform.net'||['app','login','invite'].some(i=>{const e=document.getElementById(i);return e&&!e.hidden}))";
    private int gekeken;
    private final Runnable kijkBinnen = new Runnable() {
        @Override public void run() {
            if (voorhang == null) return;
            if (++gekeken > 120) { voorhangWeg(); return; }
            if (gekeken == 25) voorhang.wacht("Je cloud wordt geopend…");
            web.evaluateJavascript(TE_ZIEN, r -> { if ("true".equals(r)) voorhangWeg(); });
            main.postDelayed(this, 100);
        }
    };
    private void hangVoor() {
        voorhang = new Voorkant(this);
        voorhang.gemeten(() -> Rand.kleur(this));
        voorhang.alleenKijken();
        ((ViewGroup) getWindow().getDecorView()).addView(voorhang, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        main.postDelayed(kijkBinnen, 100);
    }
    private void voorhangWeg() {
        Voorkant v = voorhang;
        if (v == null) return;
        voorhang = null;
        main.removeCallbacks(kijkBinnen);
        Rand.kleur(this);
        v.verdwijn();
    }

    /** De kleur die de webpagina achter de statusbalk wil, of null. Alleen op de hoofddraad. */
    Integer lucht;
    private void zetLucht(Integer kleur) { if (!java.util.Objects.equals(kleur, lucht)) { lucht = kleur; Rand.kleur(this); } }
    /** En achter de knoppen van de telefoon onderaan: staat er een foto achter de app, dan loopt die daar door. */
    Integer grond;
    private void zetGrond(Integer kleur) { if (!java.util.Objects.equals(kleur, grond)) { grond = kleur; Rand.kleur(this); } }
    /** Zolang de app in beeld is: vraagt er iemand om inloggen goed te keuren? */
    private final Runnable vragen = new Runnable() {
        @Override public void run() {
            if (Goedkeuren.sleutel(MainActivity.this) != null) new Thread(() -> Goedkeuren.kijk(MainActivity.this), "eigen-vragen").start();
            main.postDelayed(this, 4_000);
        }
    };
    /** De voorgekozen cloud zolang je er nog niet bent ingelogd. Pas na het inloggen is het jouw cloud (Prefs.CLOUD_URL). */
    private volatile String preset;
    /** Al vanzelf naar de voorgekozen cloud gegaan: "terug" vanaf het inlogscherm toont dan de andere keuzes. */
    private volatile boolean presetTried;
    /** Zodra de volgende pagina er staat: "terug" gaat niet meer naar de vorige cloud. */
    private boolean vergeetTerug;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Notify.channels(this);
        OfflineSleutel.start(this);
        web = Assets.webView(this);
        Voorkant.begin(this);
        if (Prefs.cloudUrl(this) != null) hangVoor();
        CookieManager.getInstance().setAcceptCookie(true);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new Phone(), "EigenPhone");
        Assistent.get(this).melder(this::event);
        web.setDownloadListener((url, ua, disposition, mime, length) -> download(url, disposition, mime));
        if (b != null && Kastje.klaar(this)) { preset = b.getString("preset"); presetTried = b.getBoolean("presetTried"); web.restoreState(b); }
        else open(getIntent());
        if (b == null && !invite(getIntent())) link(getIntent());
        // Altijd inplannen: ook zonder cloud (tijdens het opzetten) moet de app zichzelf bijwerken.
        SyncJob.schedule(this);
        // Wat is nieuw staat na een update in de schermen van je cloud, niet in een eigen venster van de app.
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        if (i.getStringExtra(EXTRA_HASH) != null) Goedkeuren.opnieuw();
        if (invite(i) || link(i)) return; // de huidige pagina blijft staan; de console gaat erboven open
        // Tik op het pictogram terwijl de app nog openstaat: niet opnieuw laden, anders ben je een half geschreven mail kwijt.
        boolean gewisseld = kies(i.getIntExtra(EXTRA_CLOUD, -1));
        String cloud = Prefs.cloudUrl(this), at = web.getUrl();
        if (!gewisseld && i.getStringExtra(EXTRA_HASH) == null && cloud != null && at != null && isCloud(Uri.parse(at)) && CloudApi.sessionToken(cloud) != null) return;
        open(i);
    }

    @Override
    protected void onDestroy() {
        Speler.stop(this);
        main.removeCallbacks(vreemdNogOpen);
        main.removeCallbacks(kijkBinnen);
        thuisnetwerk.sluit();
        if (voorlezer != null) voorlezer.dicht();
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
        out.putString("preset", preset);
        out.putBoolean("presetTried", presetTried);
    }

    @Override
    protected void onResume() {
        super.onResume();
        CookieManager.getInstance().flush();
        // Bij openen meteen bijwerken (mail, agenda, nieuwe foto's), niet pas na een kwartier.
        for (int nr : Clouds.alle(this)) if (CloudApi.fromApp(Clouds.in(this, nr)) != null) { SyncJob.runNow(this); break; }
        event(Json.obj("type", "changed")); // bijv. terug uit de instelling "onbekende apps installeren"
        Map<String, Object> webtaak = WebtaakActivity.terug();
        if (webtaak != null) event(webtaak);
        String website = FactuurActivity.terug();
        if (website != null) event(Json.obj("type", "website", "id", website));
        UpdateCheck.resumed(this);
        ScheidsDienst.luister(this::event);
        ScheidsDienst.start(this);
        Toestel.open(this);
        main.removeCallbacks(vragen);
        main.postDelayed(vragen, 300);
    }

    @Override
    protected void onPause() {
        super.onPause();
        main.removeCallbacks(vragen);
        adoptPreset(false);
        widgets();
        Toestel.open(null);
        UpdateCheck.paused(this);
        ScheidsDienst.luister(null);
        CookieManager.getInstance().flush();
    }

    @Override
    public void onBackPressed() {
        Assets.terug(web, super::onBackPressed);
    }

    /** Je verlaat de app: de widgets op je beginscherm meteen laten kloppen, zonder de agenda's die je hier hebt verborgen. */
    private void drukAf(String titel, String html) {
        vel = new WebView(this);
        vel.getSettings().setBlockNetworkLoads(true);
        vel.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }

            @Override public void onPageFinished(WebView v, String url) {
                getSystemService(PrintManager.class).print(titel, v.createPrintDocumentAdapter(titel),
                        new PrintAttributes.Builder().setMediaSize(html.contains("size:A4 landscape") ? PrintAttributes.MediaSize.ISO_A4.asLandscape() : PrintAttributes.MediaSize.ISO_A4).build());
            }
        });
        vel.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void widgets() {
        String at = web.getUrl();
        if (at != null && Prefs.cloudUrl(this) != null && isCloud(Uri.parse(at)))
            web.evaluateJavascript("(()=>{try{return Object.keys(localStorage).filter(k=>k.startsWith('eigen-agenda-verborgen:')).flatMap(k=>JSON.parse(localStorage.getItem(k))??[])}catch{return null}})()",
                    r -> { try { Widgets.verborgen(this, Json.parse(r)); } catch (RuntimeException e) { /* geen antwoord van de pagina: dan geldt de vorige keuze */ } });
        Widgets.ververs(this, 1_000);
    }

    /** Er is een cloud van deze telefoon gehaald: weg van zijn pagina, naar je andere cloud of het startscherm. */
    void gewist() {
        Prefs.setStr(this, Prefs.PRESET_OFF, "1"); // eerst laten kiezen
        preset = null;
        String at = web.getUrl();
        if (at != null && Prefs.cloudUrl(this) != null && isCloud(Uri.parse(at))) return; // het ging om een cloud die niet open is
        vergeetTerug = true;
        open(null);
    }

    /** Een andere cloud openen, als die nog verbonden is. Geeft true als er echt is gewisseld. */
    private boolean kies(int nr) {
        if (nr == Clouds.actief(this) || !Clouds.bestaat(this, nr)) return false;
        Speler.stop(this); // wat er werd voorgelezen hoort bij de vorige cloud
        Clouds.kies(this, nr);
        vergeetTerug = true;
        return true;
    }

    private void open(Intent i) {
        if (i != null) kies(i.getIntExtra(EXTRA_CLOUD, -1));
        String cloud = Prefs.cloudUrl(this);
        preset = null;
        presetTried = false;
        if (cloud == null) { web.loadUrl(Assets.ORIGIN + "/start.html"); return; }
        String hash = i != null ? i.getStringExtra(EXTRA_HASH) : null;
        String url = cloud + "/" + (hash != null && hash.startsWith("#") ? hash : "");
        if (!Kastje.klaar(this)) { web.loadUrl(Assets.ORIGIN + "/start.html#offline"); return; }
        if (CloudApi.sessionToken(cloud) != null && Thuisnetwerk.mag(this)) { web.loadUrl(url); return; }
        Context hier = Clouds.vast(this);
        // Niet (meer) ingelogd: eerst zelf inloggen met het bewaarde wachtwoord, dan pas laden (geen inlogscherm).
        new Thread(() -> {
            boolean mag = thuisnetwerk.vraag(cloud);
            if (mag) CloudLogin.ensure(hier, cloud);
            main.post(() -> { if (cloud.equals(Prefs.cloudUrl(this))) web.loadUrl(mag ? url : Assets.ORIGIN + "/start.html#offline"); }); // intussen gewisseld: dan niet meer
        }, "eigen-inloggen").start();
    }

    /**
     * Uitnodiging van een aanbieder: {@code eigencloud://uitnodiging?dienst=<https-adres, url-gecodeerd>&code=<code>}.
     * Wordt bewaard tot de console hem ophaalt ({@code EigenNative.pendingInvite()}), en de console gaat open.
     */
    private boolean invite(Intent i) {
        if (i == null || !Intent.ACTION_VIEW.equals(i.getAction()) || i.getData() == null) return false;
        if ((i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false; // uit "recente apps": al verwerkt
        Uri u = i.getData();
        if (!"eigencloud".equals(u.getScheme()) || !"uitnodiging".equals(u.getHost())) return false;
        String dienst = validDienst(u.getQueryParameter("dienst"));
        String code = u.getQueryParameter("code");
        if (dienst == null || code == null || !code.matches("[A-Za-z0-9-]{4,40}")) {
            Toast.makeText(this, Taal.t(this, "Deze uitnodigingslink klopt niet. Vraag je aanbieder om een nieuwe."), Toast.LENGTH_LONG).show();
            return true;
        }
        Prefs.setStr(this, Prefs.INVITE_DIENST, dienst);
        Prefs.setStr(this, Prefs.INVITE_CODE, code);
        Prefs.setStr(this, Prefs.PRESET_OFF, "1"); // je neemt een cloud bij deze aanbieder
        Toast.makeText(this, Taal.t(this, "Uitnodiging van " + Uri.parse(dienst).getHost()), Toast.LENGTH_SHORT).show();
        ConsoleActivity.open(this);
        return true;
    }

    /**
     * Koppellink uit je eigen cloud (Instellingen, Telefoon): {@code eigencloud://verbinden?cloud=<https-adres, url-gecodeerd>}.
     * Er staat alleen een adres in, geen wachtwoord of sleutel; inloggen doe je daarna zelf. Omdat iedereen zo'n link kan
     * maken, vraagt de app altijd eerst of het adres klopt. Een cloud die al verbonden is, blijft dat gewoon.
     */
    private boolean link(Intent i) {
        if (i == null || !Intent.ACTION_VIEW.equals(i.getAction()) || i.getData() == null) return false;
        if ((i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        Uri u = i.getData();
        if ("eigencloud".equals(u.getScheme()) && "kastje".equals(u.getHost())) { kastjeLink(KastjeRegel.adres(u.getQueryParameter("a")), u.getQueryParameter("v")); return true; }
        if (!"eigencloud".equals(u.getScheme()) || !"verbinden".equals(u.getHost())) return false;
        String url = validDienst(u.getQueryParameter("cloud")), thuis = KastjeRegel.getypt(url);
        if (thuis != null) { kastjeLink(thuis, null); return true; }
        if (url == null || url.indexOf('/', "https://".length()) >= 0) {
            Toast.makeText(this, Taal.t(this, "Deze koppellink klopt niet. Open hem opnieuw vanuit je cloud."), Toast.LENGTH_LONG).show();
            return true;
        }
        String host = url.substring("https://".length());
        for (int nr : Clouds.alle(this)) if (url.equals(Prefs.cloudUrl(Clouds.in(this, nr)))) {
            Toast.makeText(this, Taal.t(this, "Deze telefoon is al verbonden met " + host), Toast.LENGTH_LONG).show();
            return true;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(Taal.t(this, "Verbinden met " + host + "?"))
                .setMessage(Taal.t(this, "Je wachtwoord vul je daarna zelf in. Ga alleen verder als dit het adres van je eigen cloud is.")
                        + (Clouds.alle(this).isEmpty() ? "" : "\n\n" + Taal.t(this, "Hij komt erbij: " + Clouds.naam(this) + " blijft ook verbonden.")))
                .setPositiveButton(Taal.t(this, "Verbinden"), (d, w) -> new Thread(() -> {
                    try {
                        connectTo(url);
                    } catch (IOException e) {
                        main.post(() -> Toast.makeText(this, Taal.t(this, e.getMessage()), Toast.LENGTH_LONG).show());
                    }
                }).start())
                .setNegativeButton(Taal.t(this, "Annuleren"), null)
                .show();
        return true;
    }

    /** De code op het scherm van een kastje ({@code eigencloud://kastje?a=<adres in huis>&v=<vingerafdruk>}), of de link op zijn inlogscherm; daar staat geen vingerafdruk in. */
    private void kastjeLink(String adres, String vinger) {
        if (adres == null || vinger != null && !KastjeRegel.vinger(vinger)) { Toast.makeText(this, Taal.t(this, "Deze code klopt niet. Scan hem opnieuw op het scherm van je kastje."), Toast.LENGTH_LONG).show(); return; }
        for (int nr : Clouds.alle(this)) if (vinger != null && vinger.equals(Kastje.vinger(Clouds.in(this, nr)))) {
            Toast.makeText(this, Taal.t(this, "Deze telefoon is al verbonden met dit kastje."), Toast.LENGTH_LONG).show();
            return;
        }
        new Thread(() -> {
            try { zoekKastje(adres, vinger); } catch (IOException e) { main.post(() -> Toast.makeText(this, Taal.t(this, e.getMessage()), Toast.LENGTH_LONG).show()); }
        }, "eigen-kastje-link").start();
    }

    /** Staat er een kastje op dit adres (of heet het zo)? Dan vraagt de app of het dat van jou is. Blokkeert. */
    private void zoekKastje(String waar, String vinger) throws IOException {
        if (!(KastjeRegel.local(waar) ? thuisnetwerk.vraag() : thuisnetwerk.vraag("https://" + waar))) throw new IOException(Thuisnetwerk.GEEN_TOEGANG);
        Kastje.Gevonden g = KastjeRegel.local(waar) ? null : Kastje.kijk(this, waar, 5_000);
        // Niet daar, maar misschien gaf je router het intussen een ander adres.
        if (g == null || vinger != null && !vinger.equals(g.vinger)) {
            g = null;
            for (Kastje.Gevonden x : Kastje.zoek(this, 5_000, false, x -> vinger == null || x.vinger.equals(vinger), null)) if (vinger == null || x.vinger.equals(vinger)) g = x;
        }
        if (g == null) throw new IOException("De app vindt je kastje niet. Staat het aan, zit het met een netwerkkabel aan je router, en zit deze telefoon op de wifi van thuis?");
        Kastje.Gevonden dit = metStand(g);
        main.post(() -> kastjeVraag(dit, vinger != null));
    }

    /** Met wat het kastje over zichzelf zegt, als het nog hetzelfde is. Blokkeert. */
    private Kastje.Gevonden metStand(Kastje.Gevonden g) {
        Kastje.Gevonden nu = g.stand != null ? g : Kastje.kijk(this, g.adres, 5_000);
        return nu != null && nu.vinger.equals(g.vinger) ? nu : g;
    }

    /** Dit kastje is nog van niemand, of juist al van iemand, en je hebt al een cloud: dan is een nieuwe cloud beginnen niet het enige. Geeft false als het gewoon verbinden is. */
    private boolean kastjeKeuze(Kastje.Gevonden g) {
        String cloud = Prefs.cloudUrl(this);
        boolean lid = g.stand != null && "lid".equals(g.stand.get("fase")), nieuw = g.stand != null && !Boolean.FALSE.equals(g.stand.get("eigen")), hier = cloud != null && cloud.startsWith("https://");
        if (!lid && !(g.vrij() && (hier || !nieuw))) return false;
        String zin = lid ? "Dit kastje hoort al bij een cloud. Wat het doet, kies je in die cloud bij Kastjes thuis."
                : !hier ? "Dit kastje is te oud of te klein voor een eigen cloud. Het kan wel een kopie bewaren van een cloud die je al hebt. Verbind de app eerst met die cloud."
                : nieuw ? "Dit kastje is nog van niemand. Het kan iets doen voor de cloud die je al hebt, of een nieuwe cloud worden." : "Dit kastje is nog van niemand. Een eigen cloud past er niet op, maar het kan wel iets doen voor de cloud die je al hebt.";
        AlertDialog.Builder b = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert).setTitle(Taal.t(this, "Je kastje thuis"))
                .setMessage(Taal.t(this, "Controlecode: " + KastjeRegel.code(g.vinger)) + "\n\n" + Taal.t(this, zin))
                .setNegativeButton(Taal.t(this, "Annuleren"), (d, w) -> event(Json.obj("type", "connect", "error", "")))
                .setOnCancelListener(d -> event(Json.obj("type", "connect", "error", "")));
        if (hier) b.setPositiveButton(Taal.t(this, lid ? "Naar mijn cloud" : "Bij mijn cloud"), (d, w) -> open(new Intent().putExtra(EXTRA_HASH, "#instellingen/kastjes")));
        if (!lid && hier && nieuw) b.setNeutralButton(Taal.t(this, "Nieuwe cloud"), (d, w) -> kastjeVerbind(g));
        b.show();
        return true;
    }

    /** Is dit jouw kastje? {@code zeker}: de vingerafdruk komt van zijn eigen scherm, dan hoef je niets te vergelijken. */
    private void kastjeVraag(Kastje.Gevonden g, boolean zeker) {
        if (isFinishing() || isDestroyed() || kastjeKeuze(g)) return;
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(Taal.t(this, "Verbinden met dit kastje?"))
                .setMessage(Taal.t(this, "Adres: " + KastjeRegel.host(g.adres)) + "\n" + Taal.t(this, "Controlecode: " + KastjeRegel.code(g.vinger))
                        + (zeker ? "" : "\n\n" + Taal.t(this, "Zie je op een scherm aan het kastje of in je cloud ook een controlecode? Kijk dan of die hetzelfde is."))
                        + (Clouds.alle(this).isEmpty() ? "" : "\n\n" + Taal.t(this, "Hij komt erbij: " + Clouds.naam(this) + " blijft ook verbonden.")))
                .setPositiveButton(Taal.t(this, "Verbinden"), (d, w) -> kastjeVerbind(g))
                .setNegativeButton(Taal.t(this, "Annuleren"), (d, w) -> event(Json.obj("type", "connect", "error", "")))
                .setOnCancelListener(d -> event(Json.obj("type", "connect", "error", "")))
                .show();
    }

    private void kastjeVerbind(Kastje.Gevonden g) {
        new Thread(() -> {
            try {
                int nr = Kastje.erbij(this, g.vinger, g.adres);
                preset = null;
                main.post(() -> {
                    if (!kies(nr)) vergeetTerug = true;
                    SyncJob.schedule(this);
                    open(null);
                });
            } catch (IOException e) { event(Json.obj("type", "connect", "error", e.getMessage())); }
        }, "eigen-kastje-erbij").start();
    }

    /** Controleren of er een Eigen Cloud draait, hem erbij zetten en openen. Blokkeert: niet op de UI-thread. */
    private void connectTo(String url) throws IOException {
        if (!thuisnetwerk.vraag(url)) throw new IOException(Thuisnetwerk.GEEN_TOEGANG);
        CloudApi.probe(url);
        preset = null; // een ander adres gekozen
        main.post(() -> {
            if (!kies(Clouds.erbij(this, url))) vergeetTerug = true;
            SyncJob.schedule(this);
            open(null);
        });
    }

    /** Alleen een https-adres zonder inlognaam, query of anker; zonder / aan het eind. */
    static String validDienst(String s) {
        if (s == null) return null;
        Uri d = Uri.parse(s.trim());
        if (!"https".equalsIgnoreCase(d.getScheme()) || d.getHost() == null || d.getHost().isEmpty() || d.getUserInfo() != null
                || d.getQuery() != null || d.getFragment() != null) return null;
        String path = d.getPath() == null ? "" : d.getPath().replaceAll("/+$", "");
        if (!path.isEmpty() && !path.matches("(/[A-Za-z0-9._~-]+)+")) return null;
        return "https://" + d.getHost().toLowerCase(java.util.Locale.ROOT) + (d.getPort() == -1 ? "" : ":" + d.getPort()) + path;
    }

    /** Ingelogd bij de voorgekozen cloud: vanaf nu is het de cloud van deze app. */
    private void adoptPreset(boolean loggedIn) {
        String url = preset;
        if (url == null || Prefs.cloudUrl(this) != null || !(loggedIn || CloudApi.sessionToken(url) != null)) return;
        preset = null;
        Clouds.erbij(this, url);
        main.post(() -> { SyncJob.schedule(this); web.clearHistory(); }); // "terug" gaat niet meer naar het startscherm
    }

    private boolean isCloud(Uri u) {
        String cloud = Prefs.cloudUrl(this);
        if (cloud == null) cloud = preset;
        if (cloud == null || u == null) return false;
        Uri c = Uri.parse(cloud);
        return c.getScheme().equals(u.getScheme()) && c.getHost().equals(u.getHost()) && c.getPort() == u.getPort();
    }

    /** Alleen onze eigen pagina's (de cloud zelf en het startscherm van de app) mogen de brug gebruiken, en niet zolang er een app van iemand anders open staat. */
    private boolean trusted() {
        Uri u = Uri.parse(currentUrl);
        return !vreemd.open() && (isCloud(u) || (Assets.ours(u) && "/start.html".equals(u.getPath())));
    }

    private final VreemdVenster vreemd = new VreemdVenster();
    private final Runnable vreemdNogOpen = new Runnable() {
        @Override public void run() {
            main.removeCallbacks(this);
            if (!vreemd.open()) return;
            int beurt = vreemd.beurt();
            web.evaluateJavascript(VreemdVenster.KIJK, r -> vreemd.gezien(beurt, r)); // dit draait alleen in de pagina zelf, nooit in een venster daarop
            main.postDelayed(this, VreemdVenster.RONDE);
        }
    };

    /** Naar een scherm van Instellingen in je cloud. Staat je cloud niet open, of heeft hij dat scherm nog niet, dan `anders`. */
    void naarScherm(String naam, Runnable anders) {
        if (!isCloud(Uri.parse(currentUrl))) { anders.run(); return; }
        web.evaluateJavascript("(()=>{if(document.querySelector('#app')?.hidden!==false||!document.querySelector('section[data-sec=" + naam + "]'))return false;location.hash='#instellingen/" + naam + "';return true})()",
                r -> { if (!"true".equals(r) && !isFinishing()) anders.run(); });
    }

    /** Er staat een nieuwe versie van de app klaar. Geeft true als je cloud in beeld is: die laat het zelf zien. */
    boolean updateKlaar(String versie) {
        String cloud = Prefs.cloudUrl(this);
        if (cloud == null || !isCloud(Uri.parse(currentUrl)) || CloudApi.sessionToken(cloud) == null) return false;
        event(Json.obj("type", "update", "available", versie));
        return true;
    }

    /** De telefoon nam de nieuwe versie niet aan. Waarom staat ook in de stand (Updater.status, "geweigerd"). */
    void updateMislukt(String zin) { event(Json.obj("type", "update", "error", zin, "geweigerd", true)); }

    /** Hoe ver het bijwerken van de app is, voor de strook onderin (web/features/bijwerken.js). */
    void updateStand(Object voortgang) { event(Json.obj("type", "updateStand", "voortgang", voortgang)); }

    private void event(Object detail) {
        String js = "window.dispatchEvent(new CustomEvent('eigenphone',{detail:" + Json.stringify(Taal.van(this).antwoord(detail, false)) + "}))";
        main.post(() -> web.evaluateJavascript(js, null));
    }

    private final class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            if (!r.isForMainFrame() && vreemd.gevraagd(r.getUrl().getPath())) main.post(vreemdNogOpen);
            return Assets.ours(r.getUrl()) ? Assets.serve(MainActivity.this, r.getUrl()) : null;
        }

        @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { currentUrl = url == null ? "" : url; zetLucht(null); zetGrond(null); }

        @Override public void onPageFinished(WebView v, String url) {
            if (vergeetTerug && url != null && (Prefs.cloudUrl(MainActivity.this) == null || isCloud(Uri.parse(url)))) { vergeetTerug = false; v.clearHistory(); }
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            // De kluis komt uit de app zelf, nooit van de server (zie KluisActivity).
            if (isCloud(u) && u.getPath() != null && u.getPath().matches("/kluis(/.*)?")) { KluisActivity.open(MainActivity.this, u.getEncodedFragment()); return true; }
            if (isCloud(u) || Assets.ours(u)) return false;
            try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (RuntimeException ignored) { /* niets om mee te openen */ }
            return true;
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame() && isCloud(r.getUrl())) v.loadUrl(Assets.ORIGIN + "/start.html#offline");
        }

        /** De webserver antwoordt wel, maar de cloud erachter niet (502): dan ons eigen scherm, dat zelf opnieuw probeert, in plaats van een kale foutpagina. */
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse a) {
            if (a.getStatusCode() == 503 && Kastje.is(MainActivity.this)) return; // het kastje laat zelf zien hoe ver het is, en gaat vanzelf verder
            if (r.isForMainFrame() && isCloud(r.getUrl()) && Storing.weg(a.getStatusCode())) v.loadUrl(Assets.ORIGIN + "/start.html#offline");
        }
    }

    private final Toestemming toestemming = new Toestemming(this, this::isCloud);
    private final Thuisnetwerk thuisnetwerk = new Thuisnetwerk(this);

    private final class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest r) { main.post(() -> toestemming.vraag(r)); }
        @Override public void onPermissionRequestCanceled(PermissionRequest r) { main.post(() -> toestemming.ingetrokken(r)); }
        @Override public void onGeolocationPermissionsShowPrompt(String van, GeolocationPermissions.Callback cb) { toestemming.vraag(van, cb); }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            if (params.isCaptureEnabled() && (cameraFoto = ScanFoto.maak(MainActivity.this, REQ_CAMERA)) != null) return true; // zonder camera-app: gewoon een foto kiezen
            Intent i = params.createIntent();
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                startActivityForResult(i, REQ_FILES);
            } catch (RuntimeException e) {
                fileCallback = null;
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req == REQ_CAMERA) {
            Uri foto = cameraFoto;
            cameraFoto = null;
            boolean gelukt = foto != null && ScanFoto.gemaakt(this, foto) && result == RESULT_OK;
            if (fileCallback != null) fileCallback.onReceiveValue(gelukt ? new Uri[]{foto} : null);
            fileCallback = null;
            return;
        }
        if (req == REQ_KOPIE) {
            String deel = result == RESULT_OK && data != null ? data.getStringExtra(KopieActivity.DEEL) : null;
            event(Json.obj("type", "zelfcontrole", "deel", deel == null ? ZelfRegels.deel("kopie", "doen", "vinger") : Json.parseObject(deel)));
            return;
        }
        if (req != REQ_FILES || fileCallback == null) { super.onActivityResult(req, result, data); return; }
        List<Uri> uris = new ArrayList<>();
        if (result == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
        }
        fileCallback.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
        fileCallback = null;
    }

    /** Bijlagen en foto's downloaden, met je inlogsessie, naar de map Downloads. */
    private void download(String url, String disposition, String mime) {
        Uri u = Uri.parse(url);
        if (!isCloud(u)) { startActivity(new Intent(Intent.ACTION_VIEW, u)); return; }
        DownloadManager.Request r = new DownloadManager.Request(u);
        String cookie = CookieManager.getInstance().getCookie(url);
        if (cookie != null) r.addRequestHeader("Cookie", cookie);
        String name = URLUtil.guessFileName(url, disposition, mime);
        r.setTitle(name);
        r.setMimeType(mime);
        r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
        getSystemService(DownloadManager.class).enqueue(r);
        Toast.makeText(this, Taal.t(this, "Downloaden: " + name), Toast.LENGTH_SHORT).show();
    }

    // ───────── Toestemmingen ─────────

    private static final String[] MELDEN = Build.VERSION.SDK_INT >= 33 ? new String[]{"android.permission.POST_NOTIFICATIONS"} : new String[0];

    /** Wat Android moet toestaan voor deze schakelaar. Bijwerken staat er bewust niet bij: dat werkt zonder meldingen. */
    private String[] permissionsFor(String flag) {
        switch (flag) {
            case Prefs.BACKUP_PHOTOS:
                if (Build.VERSION.SDK_INT >= 34) return new String[]{"android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO", "android.permission.READ_MEDIA_VISUAL_USER_SELECTED", "android.permission.ACCESS_MEDIA_LOCATION"};
                if (Build.VERSION.SDK_INT >= 33) return new String[]{"android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO", "android.permission.ACCESS_MEDIA_LOCATION"};
                if (Build.VERSION.SDK_INT >= 29) return new String[]{Manifest.permission.READ_EXTERNAL_STORAGE, "android.permission.ACCESS_MEDIA_LOCATION"};
                return new String[]{Manifest.permission.READ_EXTERNAL_STORAGE};
            case Prefs.CALENDAR:
                return new String[]{Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR};
            case Prefs.CONTACTS:
                return new String[]{Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS};
            case Prefs.CALENDAR_IN:
                return new String[]{Manifest.permission.READ_CALENDAR};
            case Prefs.CONTACTS_IN:
                return new String[]{Manifest.permission.READ_CONTACTS};
            case Prefs.NOTIFY:
            case Prefs.NOTIFY_MAIL:
            case Prefs.NOTIFY_HEALTH:
            case Prefs.NOTIFY_TASKS:
                return MELDEN;
            case Prefs.PUSH: // sneller horen is ook zonder meldingen goed (taken, widgets); dan dus niets vragen
                return Prefs.flag(this, Prefs.NOTIFY) ? MELDEN : new String[0];
            default:
                return new String[0];
        }
    }

    private boolean granted(String[] perms) {
        for (String p : perms) if (p.equals("android.permission.READ_MEDIA_IMAGES")) return PhotoBackup.permitted(this);
        for (String p : perms) {
            if (p.equals("android.permission.ACCESS_MEDIA_LOCATION")) continue; // fijn, niet nodig
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        if (toestemming.antwoord(req) || thuisnetwerk.antwoord(req) || req != REQ_PERMS || pendingFlag == null) return;
        String flag = pendingFlag;
        pendingFlag = null;
        boolean ok = granted(permissionsFor(flag));
        if (ok) enable(flag);
        else {
            Prefs.setFlag(this, flag, false);
            if (permissionsFor(flag) == MELDEN) Prefs.setFlag(this, Prefs.NOTIFY, false); // je zei net nee tegen meldingen
        }
        event(Json.obj("type", "changed", "flag", flag, "denied", !ok));
    }

    private void enable(String flag) {
        Prefs.setFlag(this, flag, true);
        if (flag.equals(Prefs.BACKUP_PHOTOS)) SyncJob.scheduleMediaTrigger(this);
        if (flag.equals(Prefs.PUSH)) { Context app = Clouds.vast(this); new Thread(() -> Push.register(app)).start(); }
        SyncJob.runNow(this);
    }

    // ───────── Brug voor de cloud-pagina's ─────────

    /** Wat de cloud (web/app.js, Instellingen → Telefoon) en het startscherm van de app kunnen aanroepen. */
    final class Phone {
        /**
         * Alleen als deze er is, opent je cloud een app van iemand anders (web/features/apps.js): dan houdt de telefoon zijn brug zolang dicht
         * ({@link VreemdVenster}). Aanroepen laat hem meteen kijken of het venster al weg is.
         */
        @JavascriptInterface
        public void appVenster() { main.post(vreemdNogOpen); }

        @JavascriptInterface
        public String info() {
            if (!trusted()) return "null";
            MainActivity c = MainActivity.this;
            adoptPreset(false);
            String cloud = Prefs.cloudUrl(c);
            Map<String, Object> backup = Json.obj("photos", Prefs.flag(c, Prefs.BACKUP_PHOTOS), "videos", Prefs.flag(c, Prefs.BACKUP_VIDEOS),
                    "wifiOnly", Prefs.flag(c, Prefs.BACKUP_WIFI_ONLY), "chargingOnly", Prefs.flag(c, Prefs.BACKUP_CHARGING_ONLY),
                    "permitted", PhotoBackup.permitted(c), "mappen", true, "pending", Prefs.flag(c, Prefs.BACKUP_PHOTOS) ? PhotoBackup.pending(c) : null,
                    "last", Prefs.num(c, "backup.last"), "failed", Prefs.num(c, "backup.failed"), "state", Prefs.str(c, "backup.state"), "stateText", Taal.t(c, Prefs.str(c, "backup.state")), "blocker", Prefs.flag(c, Prefs.BACKUP_PHOTOS) ? PhotoBackup.blocker(c) : null);
            return Json.stringify(Taal.van(c).antwoord(Json.obj("version", BuildConfig.VERSION_NAME, "versionCode", BuildConfig.VERSION_CODE, "repo", BuildConfig.UPDATE_REPO, "cloudNaam", Clouds.naam(c), "kastje", Kastje.is(c) ? Json.obj("adres", KastjeRegel.host(Kastje.adres(c)), "code", KastjeRegel.code(Kastje.vinger(c))) : null,
                    "android", android.os.Build.VERSION.RELEASE, "device", android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL, "cloud", cloud,
                    "voorkant", VoorkantRegel.nu(Prefs.str(c, Prefs.THEMA), java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)), "preset", Prefs.presetCloud(), "presetAuto", cloud == null && !presetTried && !"1".equals(Prefs.str(c, Prefs.PRESET_OFF)),
                    "backgroundLogin", cloud != null && CloudApi.sessionToken(cloud) != null,
                    "backup", backup,
                    "calendar", Json.obj("on", Prefs.flag(c, Prefs.CALENDAR), "permitted", CalendarSync.permitted(c), "last", Prefs.num(c, "calendar.last"),
                            "count", Prefs.num(c, "calendar.count"), "error", Prefs.str(c, "calendar.error")),
                    "calendarIn", Json.obj("on", Prefs.flag(c, Prefs.CALENDAR_IN), "last", Prefs.num(c, "calendarIn.last"), "agendas", Prefs.num(c, "calendarIn.agendas"),
                            "count", Prefs.num(c, "calendarIn.count"), "error", Prefs.str(c, "calendarIn.error")),
                    "contacts", Json.obj("on", Prefs.flag(c, Prefs.CONTACTS), "permitted", ContactsSync.permitted(c), "last", Prefs.num(c, "contacts.last"),
                            "count", Prefs.num(c, "contacts.count"), "let", Prefs.str(c, "contacts.let"),
                            // Een oudere cloud laat alleen "error" zien.
                            "error", Prefs.str(c, "contacts.error") != null ? Prefs.str(c, "contacts.error") : Prefs.str(c, "contacts.let")),
                    "contactsIn", Json.obj("on", Prefs.flag(c, Prefs.CONTACTS_IN), "gekozen", TelefoonContacten.gekozen(c), "last", Prefs.num(c, "contactsIn.last"), "count", Prefs.num(c, "contactsIn.count"),
                            "hierWeg", Prefs.num(c, "contactsIn.hierWeg"), "error", Prefs.str(c, "contactsIn.error")),
                    "notify", Json.obj("all", Prefs.flag(c, Prefs.NOTIFY), "mail", Prefs.flag(c, Prefs.NOTIFY_MAIL), "health", Prefs.flag(c, Prefs.NOTIFY_HEALTH), "tasks", Prefs.flag(c, Prefs.NOTIFY_TASKS), "permitted", Notify.allowed(c)),
                    "push", Push.status(c),
                    "updates", Json.obj("on", Prefs.flag(c, Prefs.UPDATES), "status", Updater.status(c)),
                    "kopie", cloud == null ? null : Kopie.info(c), "kopieApart", !Kopie.bewaard(c).isEmpty(),
                    "fouten", Json.obj("on", Prefs.flag(c, Prefs.ERRORS), "wacht", Foutlogboek.wachtend(c)),
                    "sync", Json.obj("last", Prefs.num(c, "sync.last"), "error", Prefs.str(c, "sync.error")),
                    "slot", Json.obj("on", Prefs.flag(c, Prefs.SLOT), "kan", Appslot.kan(c), "na", SlotRegel.keuze(Prefs.num(c, Prefs.SLOT_NA))),
                    "biometric", Biometrics.available(c), "goedkeuren", Json.obj("kan", Goedkeuren.kan(c), "sleutel", Goedkeuren.sleutel(c)), "console", ConsoleBackend.get(c).vault.exists(),
                    "dienst", Prefs.str(c, Prefs.DIENST_URL),
                    "dienstOwn", Prefs.str(c, Prefs.DIENST_OWN_URL), "dienstName", Prefs.str(c, Prefs.DIENST_OWN_NAME),
                    "dienstOnly", "1".equals(Prefs.str(c, Prefs.DIENST_OWN_ONLY))), false));
        }

        /** De taal die je in je cloud koos (web/features/taal.js); de schermen van de app zelf gaan mee. */
        @JavascriptInterface
        public void taal(String keuze) {
            if (trusted()) main.post(() -> Taal.kies(MainActivity.this, String.valueOf(keuze)));
        }

        /** Het thema dat je in je cloud koos (web/features/thema.js), voor de balken van de telefoon en de schermen van de app zelf. Leeg: standaard. */
        @JavascriptInterface
        public void thema(String json) {
            if (!trusted() || json == null || json.length() > 8000) return;
            main.post(() -> {
                Prefs.setStr(MainActivity.this, Prefs.THEMA, json.isEmpty() ? null : json);
                Voorkant.begin(MainActivity.this);
                Rand.kleur(MainActivity.this);
            });
        }

        /** De kleur achter de statusbalk zolang dit scherm er is (web/features/opbouw.js); leeg is weer die van het thema. */
        @JavascriptInterface
        public void rand(String kleur) {
            if (trusted()) main.post(() -> zetLucht(ThemaRegel.kleur(kleur)));
        }

        /** En de kleur onderaan, achter de knoppen van de telefoon: de onderkant van de foto achter de app. */
        @JavascriptInterface
        public void randOnder(String kleur) {
            if (trusted()) main.post(() -> zetGrond(ThemaRegel.kleur(kleur)));
        }

        @JavascriptInterface
        public void set(String flag, boolean on) {
            if (!trusted()) return;
            main.post(() -> {
                if (!on) {
                    Context hier = Clouds.vast(MainActivity.this);
                    Prefs.setFlag(MainActivity.this, flag, false);
                    if (flag.equals(Prefs.CALENDAR)) new Thread(() -> CalendarSync.remove(hier, Clouds.rekening(hier))).start();
                    if (flag.equals(Prefs.CONTACTS)) new Thread(() -> ContactsSync.remove(hier, Clouds.rekening(hier))).start();
                    if (flag.equals(Prefs.CONTACTS_IN)) new Thread(() -> TelefoonContacten.uit(hier)).start();
                    if (flag.equals(Prefs.NOTIFY_TASKS)) Herinneringen.forget(MainActivity.this);
                    if (flag.equals(Prefs.NOTIFY)) Meldingen.ververs(getApplicationContext());
                    if (flag.equals(Prefs.PUSH)) new Thread(() -> Push.unregister(hier)).start();
                    event(Json.obj("type", "changed", "flag", flag));
                    return;
                }
                String[] perms = permissionsFor(flag);
                if (granted(perms)) { enable(flag); event(Json.obj("type", "changed", "flag", flag)); return; }
                pendingFlag = flag;
                requestPermissions(perms, REQ_PERMS);
            });
        }

        /** De agenda's op deze telefoon (web/features/telefoonagenda.js). Welke meedoen bewaart de cloud. */
        @JavascriptInterface
        public String agendaBronnen() { return trusted() ? Json.stringify(Taal.van(MainActivity.this).antwoord(TelefoonAgenda.scherm(MainActivity.this), false)) : "null"; }

        /** De accounts op deze telefoon waar contacten in staan, en welke je koos (web/features/telefooncontacten.js). */
        @JavascriptInterface
        public String contactBronnen() { return trusted() ? Json.stringify(Taal.van(MainActivity.this).antwoord(TelefoonContacten.scherm(MainActivity.this), false)) : "null"; }

        /** Welke accounts meedoen. Daarna haalt de app meteen op. */
        @JavascriptInterface
        public void contactKeuze(String json) {
            if (!trusted()) return;
            TelefoonContacten.kies(Clouds.vast(MainActivity.this), String.valueOf(json));
            SyncJob.runNow(MainActivity.this);
            main.post(() -> event(Json.obj("type", "changed", "flag", Prefs.CONTACTS_IN)));
        }

        /** "all" = ook alles wat al op de telefoon staat; "now" = alleen nieuwe foto's vanaf nu. */
        @JavascriptInterface
        public void backupFrom(String mode) {
            if (!trusted()) return;
            Prefs.setNum(MainActivity.this, "backup.failed", 0);
            if ("now".equals(mode)) PhotoBackup.startFromNow(MainActivity.this);
            else PhotoBackup.startFromAll(MainActivity.this);
            event(Json.obj("type", "changed"));
        }

        /** Een bestand dat je met deze app opent (OpenActivity): wat het is, de inhoud in stukken, en weg ermee. */
        @JavascriptInterface
        public String geopend() { return trusted() ? OpenActivity.wat(MainActivity.this) : ""; }

        @JavascriptInterface
        public String geopendStuk(double van) { return trusted() ? OpenActivity.stuk(MainActivity.this, (long) van) : ""; }

        @JavascriptInterface
        public void geopendKlaar() { if (trusted()) OpenActivity.klaar(MainActivity.this); }

        /** Het slot op de app aan of uit, en na hoeveel minuten uit beeld het weer dichtgaat (Appslot). */
        @JavascriptInterface
        public void slot(boolean aan, int na) {
            if (!trusted()) return;
            main.post(() -> {
                Prefs.setFlag(MainActivity.this, Prefs.SLOT, aan);
                Prefs.setNum(MainActivity.this, Prefs.SLOT_NA, SlotRegel.keuze(na));
                Appslot.ontgrendeld(); // je bent al binnen: het geldt vanaf de volgende keer
                Appslot.voorbeeld(MainActivity.this);
                event(Json.obj("type", "changed", "flag", Prefs.SLOT));
            });
        }

        /** Je cloud als bewaarplek voor andere apps (Bewaarplek). Geeft altijd de stand terug; de proef antwoordt als event {type:"bewaarplek"}. */
        @JavascriptInterface
        public String bewaarplek(String doe) {
            if (!trusted()) return "null";
            android.content.Context c = Clouds.vast(MainActivity.this);
            switch (String.valueOf(doe)) {
                case "aan:1": BewaarplekWerk.zetAan(c, true); break;
                case "aan:0": BewaarplekWerk.zetAan(c, false); break;
                case "wifi:1": BewaarplekWerk.zetWifi(c, true); break;
                case "wifi:0": BewaarplekWerk.zetWifi(c, false); break;
                case "nu": BewaarplekWerk.opnieuw(c); break;
                case "ververs": BewaarplekWerk.ververs(c); break;
                case "proef": new Thread(() -> event(Json.obj("type", "bewaarplek", "error", Taal.t(c, BewaarplekWerk.proef(c)))), "eigen-bewaarplek-proef").start(); break;
                default: break;
            }
            return Json.stringify(Taal.van(c).antwoord(BewaarplekWerk.stand(c), false));
        }

        /** Een widget op het beginscherm zetten: "agenda" of "taken". */
        @JavascriptInterface
        public void widget(String soort) {
            if (!trusted()) return;
            main.post(() -> { if ("klok".equals(soort)) Stopwatch.erbij(MainActivity.this); else Widgets.erbij(MainActivity.this, "agenda".equals(soort)); });
        }

        /** De stopwatch van Werk loopt sinds {@code begin} (0 = hij staat stil); {@code naam} is waarvoor. */
        @JavascriptInterface
        public void klok(String begin, String naam) {
            if (!trusted()) return;
            long sinds;
            try { sinds = Long.parseLong(String.valueOf(begin)); } catch (NumberFormatException e) { return; }
            long nu = System.currentTimeMillis();
            Stopwatch.zet(getApplicationContext(), sinds > nu - 172_800_000L && sinds <= nu + 60_000 ? sinds : 0, naam == null ? null : naam.substring(0, Math.min(200, naam.length())));
        }

        /** Wat er wordt voorgelezen (web/shared/voorlezen.js), als json; {} = niets meer. */
        @JavascriptInterface
        public void speler(String json) {
            if (!trusted() || json == null || json.length() > 20_000) return;
            Object s;
            try { s = Json.parse(json); } catch (RuntimeException e) { return; }
            if (s instanceof Map) main.post(() -> Speler.stand(getApplicationContext(), Json.asMap(s), MainActivity.this::event));
        }

        /** Meebeslissen als de hoofdserver uitvalt (web/features/meebeslissen.js): {aan, id, vrij, stand: {op, van, stemt}}. */
        @JavascriptInterface
        public String scheids() { return trusted() ? Json.stringify(ScheidsDienst.info(MainActivity.this)) : "null"; }

        /** Koppelen, met wat de cloud op POST /api/cluster/telefoon antwoordde. */
        @JavascriptInterface
        public boolean scheidsAan(String json) {
            if (!trusted() || !isCloud(Uri.parse(currentUrl)) || json == null || json.length() > 10_000) return false;
            try { if (!ScheidsDienst.aan(MainActivity.this, Json.parseObject(json))) return false; } catch (RuntimeException e) { return false; }
            new Thread(() -> { for (String adres : ScheidsDienst.adressen(MainActivity.this)) if (!thuisnetwerk.vraag(adres)) return; ScheidsDienst.start(MainActivity.this); }).start(); // staat een server in huis, dan vraagt Android dat eerst
            return true;
        }

        @JavascriptInterface
        public void scheidsUit() { if (trusted()) ScheidsDienst.vergeet(MainActivity.this); }

        /** Vraagt Android of de app ook contact mag houden als de telefoon stilligt. */
        @JavascriptInterface
        public void scheidsVrij() {
            if (trusted()) main.post(() -> { try { startActivity(ScheidsDienst.vraagVrij(MainActivity.this)); } catch (android.content.ActivityNotFoundException e) { /* dit toestel kent het venster niet */ } });
        }

        /** De kopie op deze telefoon aanzetten ({@link Kopie}), met wat de cloud op POST /api/security/telefoonkopie antwoordde. */
        @JavascriptInterface
        public boolean kopieAan(String json) {
            if (!trusted() || !isCloud(Uri.parse(currentUrl)) || json == null || json.length() > 2000) return false;
            try { return Kopie.zetAan(Clouds.vast(MainActivity.this), Json.parseObject(json)); } catch (RuntimeException e) { return false; }
        }

        /** Welke delen meegaan, hoeveel ruimte ze mogen nemen en hoe vaak: {delen, max, week}. */
        @JavascriptInterface
        public String kopieKies(String json) {
            if (!trusted()) return "";
            Context c = Clouds.vast(MainActivity.this);
            Map<String, Object> keuze = Json.parseObject(json);
            if (Kopie.minder(c, keuze)) { main.post(() -> KopieVraag.minder(MainActivity.this, c, keuze, this::kopieAnders)); return "vraag"; }
            Kopie.kies(c, keuze);
            return "";
        }

        private void kopieAnders() { event(Json.obj("type", "changed", "flag", "kopie")); }

        @JavascriptInterface
        public void kopieNu() { if (trusted()) KopieJob.nu(MainActivity.this); }

        @JavascriptInterface
        public void kopieUit() {
            if (!trusted()) return;
            Context c = Clouds.vast(MainActivity.this);
            main.post(() -> KopieVraag.stoppen(MainActivity.this, c, () -> event(Json.obj("type", "kopieuit"))));
        }

        /** Er was ineens veel weg: vragen of dat klopt. */
        @JavascriptInterface
        public void kopieAkkoord() {
            if (!trusted()) return;
            Context c = Clouds.vast(MainActivity.this);
            main.post(() -> KopieVraag.akkoord(MainActivity.this, c, this::kopieAnders));
        }

        /** De kopie bekijken, ook als er geen cloud is. */
        @JavascriptInterface
        public void kopieOpen() { if (trusted()) main.post(() -> startActivity(new Intent(MainActivity.this, KopieActivity.class))); }

        /** Zelfcontrole (web/features/zelfcontrole.js): elke uitkomst komt als gebeurtenis "zelfcontrole", zie {@link Zelfcontrole}. */
        @JavascriptInterface
        public void zelfcontrole() { if (trusted() && isCloud(Uri.parse(currentUrl))) Zelfcontrole.start(Clouds.vast(MainActivity.this), MainActivity.this::event); }

        /** Doet de kopie op deze telefoon het? Eerst je vingerafdruk of pincode; de uitslag komt als dezelfde gebeurtenis. */
        @JavascriptInterface
        public void zelfcontroleKopie() {
            if (trusted()) main.post(() -> startActivityForResult(new Intent(MainActivity.this, KopieActivity.class).putExtra(KopieActivity.NAKIJKEN, Clouds.nr(MainActivity.this)), REQ_KOPIE));
        }

        /** Wat Beheer over je herstelblad zei toen je het daar het laatst nakeek, of "null". */
        @JavascriptInterface
        public String zelfcontroleBlad() { String s = trusted() ? Prefs.str(MainActivity.this, Zelfcontrole.BLAD) : null; return s == null ? "null" : s; }

        /** De instellingen van Android voor deze app: batterij, toestemmingen, meldingen. */
        @JavascriptInterface
        public void appInstellingen() {
            if (trusted()) main.post(() -> startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null))));
        }

        /** Voorlezen (web/shared/voorlezen.js), als json; {} = stil. */
        @JavascriptInterface
        public void voorlezen(String json) {
            if (!trusted() || json == null || json.length() > 5_000_000) return;
            Object s;
            try { s = Json.parse(json); } catch (RuntimeException e) { return; }
            if (s instanceof Map) main.post(() -> {
                if (voorlezer == null) voorlezer = new Voorlezer(MainActivity.this, MainActivity.this::event);
                voorlezer.doe(Json.asMap(s));
            });
        }

        /** Van welke websites van leveranciers deze telefoon je gegevens heeft, en wat er nu loopt ({@link FactuurRun}). */
        @JavascriptInterface
        public String websites() {
            if (!trusted()) return "null";
            FactuurRun r = FactuurRun.LOPEND.get();
            return Json.stringify(Json.obj("bekend", FactuurSites.bekend(MainActivity.this), "zonder", FactuurSites.zonder(MainActivity.this), "bezig", r == null ? null : Json.obj("id", r.id, "stand", r.stand())));
        }

        /** Het venster voor je gebruikersnaam en wachtwoord. De pagina krijgt ze niet te zien, alleen dat het klaar is. */
        @JavascriptInterface
        public void websiteGegevens(String id, String naam, String domeinen) {
            if (!trusted() || id == null) return;
            java.util.List<String> d = new java.util.ArrayList<>();
            for (Object x : Json.listAt(Json.parse(domeinen))) d.add(String.valueOf(x));
            main.post(() -> FactuurSites.vraag(MainActivity.this, id, String.valueOf(naam), d, () -> event(Json.obj("type", "website", "id", id))));
        }

        @JavascriptInterface
        public void websiteVergeet(String id) { if (trusted()) FactuurSites.vergeet(MainActivity.this, id); }

        /** Nu ophalen: op de achtergrond, of met de website in beeld. */
        @JavascriptInterface
        public void websiteOphalen(String id, boolean meekijken) {
            if (!trusted() || id == null) return;
            main.post(() -> {
                if (meekijken) startActivity(new Intent(MainActivity.this, FactuurActivity.class).putExtra(FactuurActivity.EXTRA_ID, id));
                else FactuurJob.nu(getApplicationContext(), id);
            });
        }

        /** Welke webtaken op deze telefoon zijn voorgedaan, en bij welke de app zelf inlogt ({@link WebtaakRun}). */
        @JavascriptInterface
        public String webtaken() {
            if (!trusted()) return "null";
            WebtaakRun r = WebtaakRun.LOPEND.get();
            return Json.stringify(Json.obj("hier", FactuurSites.taken(MainActivity.this, false), "inlog", FactuurSites.taken(MainActivity.this, true), "bezig", r == null ? null : r.id));
        }

        /** Voordoen, of nu doen met de website in beeld. */
        @JavascriptInterface
        public void webtaakOpen(String id, boolean doen) { if (trusted() && id != null) main.post(() -> startActivity(WebtaakActivity.intent(MainActivity.this, id, doen))); }

        /** Het venster voor je gebruikersnaam en wachtwoord. De pagina krijgt ze niet te zien, alleen dat het klaar is. */
        @JavascriptInterface
        public void webtaakInlog(String id, String naam) {
            if (trusted() && id != null) main.post(() -> FactuurSites.vraagInlog(MainActivity.this, id, String.valueOf(naam), () -> event(Json.obj("type", "webtaak", "id", id))));
        }

        @JavascriptInterface
        public void webtaakVergeet(String id, boolean alles) { if (trusted() && id != null) FactuurSites.vergeetTaak(MainActivity.this, id, alles); }

        /** Een bericht afdrukken of als pdf bewaren. Het vel laadt niets van buiten en voert niets uit. */
        @JavascriptInterface
        public void printHtml(String titel, String html) {
            if (!trusted() || html == null) return;
            String naam = titel == null || titel.trim().isEmpty() ? "Eigen Cloud" : titel;
            main.post(() -> drukAf(naam, html));
        }

        @JavascriptInterface
        public void syncNow() {
            if (!trusted()) return;
            SyncJob.runNow(MainActivity.this);
        }

        /** Er is een taak gewijzigd: meteen de wekker goed zetten. {@code ask}: er zit een herinnering op, dus vraag zo nodig of meldingen mogen. */
        @JavascriptInterface
        public void remindersChanged(boolean ask) {
            if (!trusted()) return;
            Widgets.ververs(MainActivity.this, 0);
            if (!Herinneringen.aan(MainActivity.this)) return;
            Context app = Clouds.vast(MainActivity.this);
            new Thread(() -> {
                try {
                    CloudApi api = CloudApi.fromApp(app);
                    if (api != null) Herinneringen.sync(app, api);
                } catch (IOException | RuntimeException e) { SyncJob.runNow(app); }
            }).start();
            if (ask && !Notify.allowed(app)) main.post(() -> {
                pendingFlag = Prefs.NOTIFY;
                requestPermissions(permissionsFor(Prefs.NOTIFY), REQ_PERMS);
            });
        }

        /** Er is iets gewijzigd bij Instellingen, Meldingen (of er kwam een proef): meteen ophalen en de wekkers goed zetten. */
        @JavascriptInterface
        public void meldingenChanged() {
            if (trusted()) Meldingen.ververs(getApplicationContext());
        }

        /** Geluid en trillen van één soort melding kiezen, in de instellingen van Android. */
        @JavascriptInterface
        public void meldingGeluid(String soort, String belang, String naam) {
            if (!trusted() || soort == null || !soort.matches("[a-z.]{3,60}") || belang == null || !belang.matches("stil|gewoon|dringend") || naam == null) return;
            main.post(() -> startActivity(Meldingen.geluid(MainActivity.this, soort, belang, naam)));
        }

        @JavascriptInterface
        public void openConsole() {
            if (!trusted()) return;
            ConsoleActivity.open(MainActivity.this);
        }

        /** De console op een route openen: "#aanbieder" (aanbieder worden, of je eigen Dienst beheren). */
        @JavascriptInterface
        public void openConsoleAt(String hash) {
            if (!trusted()) return;
            ConsoleActivity.open(MainActivity.this, hash);
        }

        /** "Op deze telefoon": "#agenda" (Google-agenda), "#fotos" (foto's), "#google" (foto's uit Takeout) of "#opslag" (ruimte). */
        @JavascriptInterface
        public void openOnPhone(String hash) {
            if (!trusted()) return;
            main.post(() -> OnPhoneActivity.open(MainActivity.this, hash));
        }

        /** "Gmail op deze telefoon": je Gmail rechtstreeks op de telefoon, los van je cloud. */
        @JavascriptInterface
        public void openGmail() {
            if (!trusted()) return;
            main.post(() -> GmailActivity.open(MainActivity.this));
        }

        /** Voor aanbieders: het beheer van je Eigen Cloud Dienst openen. Bij een fout komt er een event {type:"dienst", error}. */
        @JavascriptInterface
        public void openDienst(String url) {
            if (!trusted()) return;
            main.post(() -> {
                try {
                    String u = DienstActivity.normalize(url);
                    Prefs.setStr(MainActivity.this, Prefs.DIENST_URL, u);
                    DienstActivity.open(MainActivity.this, url);
                    event(Json.obj("type", "dienst", "url", u));
                } catch (IllegalArgumentException e) {
                    event(Json.obj("type", "dienst", "error", e.getMessage()));
                }
            });
        }

        @JavascriptInterface
        public void whatsNew() {
            if (!trusted()) return;
            main.post(() -> WhatsNew.showAll(MainActivity.this));
        }

        /** Wat er per versie veranderde, zoals de app het zelf weet: {app: van deze versie en alles ervoor, straks: van de versie die klaarstaat}. Werkt ook zonder verbinding. */
        @JavascriptInterface
        public String versies() {
            return trusted() ? WhatsNew.voorScherm(MainActivity.this) : "null";
        }

        /** Een fout in een scherm van je cloud: naar het foutlogboek. */
        @JavascriptInterface
        public void fout(String tekst) {
            if (!trusted()) return;
            Foutlogboek.scherm(getApplicationContext(), tekst);
        }

        /** Het foutlogboek van deze telefoon tonen (Over Eigen Cloud). */
        @JavascriptInterface
        public void foutenTonen() {
            if (!trusted()) return;
            main.post(() -> Foutlogboek.toon(MainActivity.this));
        }

        /** De laatste meldingen uit het foutlogboek van deze telefoon, al opgeschoond, voor "Probleem kopiëren" (web/shared/probleem.js). */
        @JavascriptInterface
        public String foutlog() { return trusted() ? Foutlogboek.laatste(MainActivity.this, 2) : ""; }

        /** Een rapport op het klembord. Geeft terug of de app het aanneemt; anders probeert de pagina het zelf. */
        @JavascriptInterface
        public boolean kopieer(String tekst) { return trusted() && Klembord.zet(MainActivity.this, tekst); }

        /** Het deelmenu van Android, met een rapport als gewone tekst: naar Claude, een mail of een bericht. */
        @JavascriptInterface
        public void deel(String tekst) { if (trusted()) Klembord.deel(MainActivity.this, tekst); }

        @JavascriptInterface
        public void checkUpdate() {
            if (!trusted()) return;
            new Thread(() -> {
                try {
                    Updater.Release r = Updater.check(MainActivity.this);
                    event(Json.obj("type", "update", "available", r != null ? r.version : null));
                } catch (IOException | RuntimeException e) {
                    event(Json.obj("type", "update", "error", "Kon niet kijken: " + e.getMessage()));
                }
            }).start();
        }

        @JavascriptInterface
        public void installUpdate() {
            if (!trusted()) return;
            if (!Updater.canInstall(MainActivity.this)) {
                Prefs.setStr(MainActivity.this, "update.pendingInstall", "1"); // terug met toestemming: meteen verder (UpdateCheck)
                startActivity(Updater.installPermissionIntent(MainActivity.this));
                return;
            }
            new Thread(() -> {
                try {
                    Updater.Release r = Updater.check(MainActivity.this);
                    if (r == null) { event(Json.obj("type", "update", "available", null)); return; }
                    event(Json.obj("type", "update", "installing", r.version));
                    Updater.install(MainActivity.this, r, () -> false);
                } catch (IOException | RuntimeException e) {
                    event(Json.obj("type", "update", "error", e.getMessage()));
                }
            }).start();
        }

        /** Opent de instelling waarmee Eigen Cloud zelf updates mag installeren. */
        @JavascriptInterface
        public void allowInstalls() {
            if (!trusted()) return;
            startActivity(Updater.installPermissionIntent(MainActivity.this));
        }

        /** Een scherm van de telefoon zelf, voor bij de uitleg als Google een nieuwe versie tegenhoudt: "toestel" of "ontwikkelaar" (web/shared/updateweigering.js). */
        @JavascriptInterface
        public void telefoonScherm(String welk) {
            if (!trusted()) return;
            String scherm = "toestel".equals(welk) ? Settings.ACTION_DEVICE_INFO_SETTINGS : "ontwikkelaar".equals(welk) ? Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS : null;
            if (scherm == null) return;
            try { startActivity(new Intent(scherm)); } catch (RuntimeException e) { startActivity(new Intent(Settings.ACTION_SETTINGS)); } // niet elke telefoon heeft dit scherm los
        }

        /** Startscherm: verbinden met een bestaande cloud. Antwoord komt als event {type:"connect"}. */
        @JavascriptInterface
        public void connect(String address) {
            if (!trusted()) return;
            new Thread(() -> {
                try {
                    String thuis = KastjeRegel.getypt(address);
                    if (thuis != null) { zoekKastje(thuis, null); return; }
                    connectTo(CloudApi.normalize(address));
                } catch (IOException | IllegalArgumentException e) {
                    event(Json.obj("type", "connect", "error", e.getMessage()));
                }
            }).start();
        }

        /** Startscherm: welke kastjes staan er op dit netwerk? Elk kastje komt als event {type:"kastje", kastje}, en aan het eind {type:"kastje", klaar, error}. */
        @JavascriptInterface
        public void kastjes() {
            if (!trusted()) return;
            new Thread(() -> {
                boolean mag = thuisnetwerk.vraag();
                if (mag) Kastje.zoek(MainActivity.this, 5_000, true, null, g -> event(Json.obj("type", "kastje", "kastje", g.json())));
                event(Json.obj("type", "kastje", "klaar", true, "error", mag ? null : Thuisnetwerk.GEEN_TOEGANG));
            }, "eigen-kastje-zoeken").start();
        }

        /** Startscherm: dit kastje (uit {@link #kastjes}) is het mijne. */
        @JavascriptInterface
        public void kastje(String adres, String vinger) {
            if (!trusted() || !KastjeRegel.vinger(vinger) || KastjeRegel.adres(adres) == null) return;
            new Thread(() -> { Kastje.Gevonden g = metStand(new Kastje.Gevonden(KastjeRegel.adres(adres), vinger)); main.post(() -> kastjeVraag(g, false)); }, "eigen-kastje-vraag").start();
        }

        /**
         * Kastjes thuis (web/features/kastjes.js): welke kastjes staan er op dit netwerk, voor de cloud die nu open is? Elk kastje komt als event
         * {type:"thuiskastje", kastje}, en aan het eind {type:"thuiskastje", klaar, mag}. {@code zelf}: je tikte op zoeken; anders vraagt de app niets.
         */
        @JavascriptInterface
        public void thuisKastjes(boolean zelf) {
            if (!trusted() || Kastje.is(MainActivity.this)) return;
            new Thread(() -> {
                boolean mag = zelf ? thuisnetwerk.vraag() : Thuisnetwerk.mag(MainActivity.this);
                if (mag) Kastje.thuis(MainActivity.this, 5_000, zelf, g -> event(Json.obj("type", "thuiskastje", "kastje", g.json())));
                event(Json.obj("type", "thuiskastje", "klaar", true, "mag", mag));
            }, "eigen-kastje-thuis").start();
        }

        /** "Ja, dit kastje is van mij": geeft het het adres van deze cloud en de code. Daarna {type:"thuiskastje", aangemeld: vinger, fout}. Je wachtwoord gaat er niet heen. */
        @JavascriptInterface
        public void thuisKastje(String adres, String vinger, String code) {
            String cloud = Prefs.cloudUrl(MainActivity.this), waar = KastjeRegel.adres(adres);
            if (!trusted() || !isCloud(Uri.parse(currentUrl)) || cloud == null || waar == null || !KastjeRegel.vinger(vinger) || !KastjeRegel.vinger(code)) return;
            new Thread(() -> event(Json.obj("type", "thuiskastje", "aangemeld", vinger, "fout", cloud.startsWith("https://") ? Kastje.meldAan(MainActivity.this, waar, vinger, cloud, code) : "cloud")), "eigen-kastje-aanmelden").start();
        }

        /** Startscherm: naar de voorgekozen cloud, zonder adres te typen. Een fout komt als event {type:"preset"}. */
        @JavascriptInterface
        public void connectPreset() {
            String url = Prefs.presetCloud();
            if (!trusted() || url == null) return;
            presetTried = true;
            Prefs.setStr(MainActivity.this, Prefs.PRESET_OFF, null);
            new Thread(() -> {
                try {
                    if (!thuisnetwerk.vraag(url)) throw new IOException(Thuisnetwerk.GEEN_TOEGANG);
                    CloudApi.probe(url);
                    main.post(() -> {
                        // Intussen toch iets anders gekozen, of al een cloud gekoppeld: dan niet meer omschakelen.
                        if (Prefs.str(MainActivity.this, Prefs.PRESET_OFF) != null || Prefs.cloudUrl(MainActivity.this) != null) return;
                        preset = url;
                        web.loadUrl(url + "/");
                    });
                } catch (IOException e) {
                    event(Json.obj("type", "preset", "error", e.getMessage()));
                }
            }).start();
        }

        /** Startscherm: je kiest zelf iets anders. De app gaat dan niet meer vanzelf naar de voorgekozen cloud. */
        @JavascriptInterface
        public void ownChoice() {
            if (!trusted()) return;
            Prefs.setStr(MainActivity.this, Prefs.PRESET_OFF, "1");
        }

        /**
         * Het inlogscherm van de cloud staat open (sessie verlopen of ingetrokken). Kan de app zelf inloggen met het
         * bewaarde wachtwoord, dan doet hij dat en herlaadt de pagina. Geeft false als dat niet kan (dan typ je zelf).
         */
        @JavascriptInterface
        public boolean signIn() {
            if (!trusted()) return false;
            Context hier = Clouds.vast(MainActivity.this);
            String cloud = Prefs.cloudUrl(hier);
            if (!CloudLogin.mayRetry(hier, cloud)) return false;
            new Thread(() -> { if (CloudLogin.again(hier, cloud)) main.post(() -> { if (Clouds.nr(hier) == Clouds.actief(hier)) web.reload(); }); else event(Json.obj("type", "signIn", "ok", false)); }).start();
            return true;
        }

        /** Je logde zelf in met je wachtwoord: de app onthoudt het (versleuteld op deze telefoon) om later zelf in te loggen. */
        @JavascriptInterface
        public void loggedIn(String user, String password, boolean owner) {
            if (!trusted() || password == null) return;
            adoptPreset(true);
            Context hier = Clouds.vast(MainActivity.this);
            String cloud = Prefs.cloudUrl(hier);
            new Thread(() -> {
                CloudLogin.remember(hier, cloud, user, password);
                Prefs.setStr(hier, "sync.error", null); // "Log in in de app" van een ronde vóór het inloggen
                SyncJob.runNow(MainActivity.this);
                if (owner) CloudLogin.changed(hier, cloud, password); // ook Wachtwoorden in Beheer bijhouden
            }).start();
        }

        /** Je wijzigde je wachtwoord (Instellingen, Account). {@code owner}: dan ook Wachtwoorden in Beheer bijwerken. */
        @JavascriptInterface
        public void passwordChanged(String password, boolean owner) {
            if (!trusted() || password == null) return;
            Context hier = Clouds.vast(MainActivity.this);
            String cloud = Prefs.cloudUrl(hier);
            new Thread(() -> {
                if (owner) CloudLogin.changed(hier, cloud, password);
                else CloudLogin.remember(hier, cloud, null, password);
            }).start();
        }

        /** Deze telefoon instellen om inloggen goed te keuren. {@code vraag} komt van de cloud; het antwoord is een event {type:"koppelen"}. */
        @JavascriptInterface
        public void telefoonKoppelen(String vraag) {
            if (!trusted() || vraag == null || !vraag.matches("[A-Za-z0-9_-]{20,400}")) return;
            main.post(() -> Goedkeuren.koppel(MainActivity.this, vraag, MainActivity.this::event));
        }

        /** Je logde zelf uit: niet meer vanzelf inloggen (tot je weer inlogt of je cloud opent vanuit Beheer). */
        @JavascriptInterface
        public void loggedOut() {
            if (!trusted()) return;
            Context hier = Clouds.vast(MainActivity.this);
            CloudApi.meldAf(Prefs.cloudUrl(hier));
            new Thread(() -> { Biometrics.forget(hier, Biometrics.KLUIS); KluisWekker.forget(hier); Goedkeuren.vergeet(hier); CloudLogin.forget(hier); Herinneringen.forget(hier); Meldingen.forget(hier); Widgets.forget(hier); Stopwatch.forget(hier); }).start();
        }

        @JavascriptInterface
        public void retry() {
            if (!trusted()) return;
            main.post(() -> open(null));
        }

        /** Storingsscherm: antwoordt de cloud weer? Antwoord komt als event {type:"bereikbaar", ok, internet, waarom, sinds}. */
        @JavascriptInterface
        public void bereikbaar() {
            String cloud = Prefs.cloudUrl(MainActivity.this);
            if (!trusted() || cloud == null) return;
            new Thread(() -> { String w = Kastje.klaar(MainActivity.this) ? Bereikbaar.waarom(cloud) : "poort", waarom = "HTTP 503".equals(w) && Kastje.is(MainActivity.this) ? null : w; event(Json.obj("type", "bereikbaar", "ok", waarom == null, "waarom", waarom, "sinds", Bereikbaar.sinds(MainActivity.this), "internet", Bereikbaar.internet(MainActivity.this), "dicht", Thuisnetwerk.dicht(MainActivity.this, cloud) ? Thuisnetwerk.GEEN_TOEGANG : null)); }).start();
        }

        /**
         * Opnieuw instellen. "console": alleen de beheerkluis van deze telefoon wissen (met je herstelsleutel haal je
         * hem terug). "all": de app helemaal leeg, alsof hij net is geïnstalleerd. Je cloud zelf blijft altijd bestaan.
         */
        @JavascriptInterface
        public void resetApp(String scope) {
            if (!trusted()) return;
            main.post(() -> {
                MainActivity c = MainActivity.this;
                ConsoleBackend.get(c).vault.destroy();
                Biometrics.forget(c, Biometrics.BEHEER);
                if ("all".equals(scope)) {
                    c.getSystemService(android.app.job.JobScheduler.class).cancelAll();
                    for (int nr : Clouds.alle(c)) Clouds.koppelLos(c, nr);
                    new Thread(() -> { OnPhoneStorage.reset(c); GmailBackend.reset(c); TelefoonSlot.wis(c); }).start();
                    long teller = Clouds.actief(c); // wat nog loopt voor een oude cloud, hoort niet bij de volgende
                    Prefs.get(c).edit().clear().apply();
                    Clouds.beginBij(c, teller);
                    Widgets.forget(c);
                    Stopwatch.forget(c);
                    Foutlogboek.wis(c);
                    CookieManager.getInstance().removeAllCookies(null);
                    android.webkit.WebStorage.getInstance().deleteAllData();
                    c.getSystemService(android.app.NotificationManager.class).cancelAll();
                    SyncJob.schedule(c); // updates van de app blijven komen
                }
                preset = null;
                presetTried = false;
                web.clearHistory();
                web.loadUrl(Assets.ORIGIN + "/start.html");
            });
        }

        /** Loskoppelen van de cloud die open is: het adres, de sessie en wat ervan op de telefoon stond (je cloud zelf blijft gewoon bestaan). */
        @JavascriptInterface
        public void forget() {
            if (!trusted()) return;
            main.post(() -> {
                Clouds.koppelLos(MainActivity.this, Clouds.actief(MainActivity.this));
                gewist();
            });
        }

        /** De cloud zei tegen de pagina dat deze telefoon is afgesloten: {door, op}. Wat de pagina bewaarde is al weg; hier gaat de rest. */
        @JavascriptInterface
        public void afgesloten(String dicht) {
            if (!trusted()) return;
            Context hier = Clouds.vast(MainActivity.this);
            new Thread(() -> Toestel.wis(hier, dicht), "eigen-afgesloten").start();
        }

        /** De clouds op deze telefoon: [{nr, naam, wie, open, ingelogd}]. */
        @JavascriptInterface
        public String clouds() { return trusted() ? Json.stringify(Clouds.lijst(MainActivity.this)) : "[]"; }

        /** Een andere cloud openen. Op de achtergrond lopen ze allemaal door. */
        @JavascriptInterface
        public void wissel(int nr) {
            if (!trusted()) return;
            main.post(() -> { if (kies(nr) || nr == Clouds.actief(MainActivity.this)) open(null); });
        }

        /** Hoe je heet in de cloud die open is, voor in de lijst. */
        @JavascriptInterface
        public void wie(String naam) {
            if (trusted() && isCloud(Uri.parse(currentUrl)) && naam != null && naam.length() <= 200) Clouds.wie(MainActivity.this, naam);
        }

        // De assistent op deze telefoon (Assistent.java); antwoorden komen terug als gebeurtenis "ai".
        @JavascriptInterface
        public String aiInfo() { return trusted() ? Taal.van(MainActivity.this).json(Assistent.get(MainActivity.this).info(), false) : "null"; }

        @JavascriptInterface
        public void aiOphalen(String id) { if (trusted()) Assistent.get(MainActivity.this).ophalen(id); }

        @JavascriptInterface
        public void aiWeg(String id) { if (trusted()) Assistent.get(MainActivity.this).weg(id); }

        @JavascriptInterface
        public void aiWifi(boolean alleen) { if (trusted()) Assistent.get(MainActivity.this).wifi(alleen); }

        @JavascriptInterface
        public void aiVraag(int nr, String json) { if (trusted() && json != null && json.length() < 200_000) Assistent.get(MainActivity.this).vraag(nr, json); }

        @JavascriptInterface
        public void aiStop() { if (trusted()) Assistent.get(MainActivity.this).stop(); }

        /** Een ingesproken vraag naar tekst: kaal geluid (16.000 metingen per seconde, mono, 16 bits) als base64; hooguit twee minuten. */
        @JavascriptInterface
        public void aiVersta(int nr, String geluid, String taal) {
            if (!trusted() || geluid == null || geluid.length() > 5_200_000 || !("nl".equals(taal) || "en".equals(taal))) return;
            Assistent.get(MainActivity.this).versta(nr, java.util.Base64.getDecoder().decode(geluid), taal);
        }
    }
}
