package nl.eigencloud.app;

import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JsResult;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;

import nl.eigencloud.core.Json;

/**
 * Een webtaak op deze telefoon: één keer voordoen, of meekijken terwijl de app hem nadoet. Je ziet de website zelf en bedient hem zoals altijd; onderaan
 * staat wat er gebeurt en wat je kunt doen. Wat je voordoet komt van hulp/webtaak-voordoen.js, en {@link WebtaakLijst} maakt er stappen van.
 */
public final class WebtaakActivity extends Scherm implements WebtaakBlad.Baas, WebtaakRun.Kijker {
    private static final String EXTRA_ID = "id", EXTRA_DOEN = "doen";
    static volatile boolean open;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final WebtaakLijst lijst = new WebtaakLijst();
    private Context hier;
    private CloudApi api;
    /** Bij welke taak je net was, voor het scherm van de cloud als je terugkomt. */
    private static volatile Map<String, Object> terug;

    private String id;
    private TextView zin;
    private LinearLayout knoppen;
    private WebView web;
    private WebtaakBlad blad;
    private WebtaakRun run;
    private List<String> nooit = new ArrayList<>();
    private List<Object> stappen = new ArrayList<>();
    private boolean opnemen, lezen, aanmelden, vraagt, bewaart;
    private String tip = "", getekend;

    /** Eén keer: wat het scherm van de cloud moet weten nu je terug bent, of null. */
    static Map<String, Object> terug() { Map<String, Object> t = terug; terug = null; return t; }

    static Intent intent(Context c, String id, boolean doen) { return new Intent(c, WebtaakActivity.class).putExtra(EXTRA_ID, id).putExtra(EXTRA_DOEN, doen); }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        id = getIntent().getStringExtra(EXTRA_ID);
        hier = Clouds.vast(this);
        api = CloudApi.fromApp(hier);
        if (id == null || api == null) { finish(); return; }
        boolean doen = getIntent().getBooleanExtra(EXTRA_DOEN, false);
        terug = Json.obj("type", "webtaak", "id", id, "voorgedaan", false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout vak = new LinearLayout(this);
        vak.setOrientation(LinearLayout.VERTICAL);
        web = new WebView(this);
        zin = new TextView(this);
        zin.setPadding(dp(14), dp(10), dp(14), dp(2));
        zin.setTextSize(16);
        zin.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        knoppen = new LinearLayout(this);
        knoppen.setPadding(dp(8), 0, dp(8), dp(4));
        vak.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        vak.addView(zin, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        vak.addView(knoppen, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(vak);
        zeg("De website wordt geopend.");
        open = true;
        new Thread(() -> {
            Map<String, Object> t = null;
            try { t = Json.asMap(api.getOrNull("/api/webtaken/" + id + "/werk")); } catch (IOException e) { /* hieronder */ }
            Map<String, Object> taak = t;
            main.post(() -> {
                if (isDestroyed()) return;
                if (taak == null) { zeg("Je cloud is nu niet bereikbaar. Probeer het straks nog eens."); return; }
                if (doen) doe(taak); else voordoen(taak);
            });
        }, "eigen-webtaak-openen").start();
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    @Override public void zeg(String tekst) { if (!isDestroyed()) zin.setText(Taal.t(this, tekst)); }

    /** Tekst en tik om en om. De laatste knop is de belangrijkste. */
    private void knoppen(Object... l) {
        knoppen.removeAllViews();
        for (int i = 0; i < l.length; i += 2) {
            Button b = new Button(this, null, i == l.length - 2 ? android.R.attr.buttonStyle : android.R.attr.borderlessButtonStyle);
            b.setText(Taal.t(this, (String) l[i]));
            b.setAllCaps(false);
            Runnable tik = (Runnable) l[i + 1];
            b.setOnClickListener(v -> tik.run());
            knoppen.addView(b, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        }
    }

    // ───────── Voordoen ─────────

    private void voordoen(Map<String, Object> taak) {
        nooit = WebtaakRun.teksten(Json.listAt(taak, "nooit"));
        blad = new WebtaakBlad(hier, web, Json.truthy(taak.get("breed")), this);
        blad.laad(Json.str(taak, "adres"));
        main.postDelayed(() -> blad.js("__wt.cookies()", null), 2500);
        teken();
        klok();
    }

    /** Elke pagina krijgt te horen of er voorgedaan wordt, ook een nieuwe. */
    private void klok() {
        if (isDestroyed() || bewaart) return;
        blad.js("(__wv.bij(" + opnemen + "," + lezen + "),__wt.stand())", r -> {
            boolean a = Json.truthy(WebtaakRegels.kaart(r).get("aanmelden"));
            if (a != aanmelden) { aanmelden = a; teken(); }
        });
        main.postDelayed(this::klok, 400);
    }

    private void teken() {
        if (isDestroyed() || bewaart) return;
        int n = lijst.aantal();
        String soort = opnemen + ":" + lezen + ":" + (n > 0);
        if (!soort.equals(getekend)) {
            getekend = soort;
            if (lezen) knoppen("Annuleren", (Runnable) () -> { lezen = false; teken(); });
            else if (!opnemen) knoppen("Begin met voordoen", (Runnable) this::beginOpnemen);
            else if (n == 0) knoppen("Tekst bijhouden", (Runnable) this::kiesTekst, "Klaar", (Runnable) this::bewaar);
            else knoppen("Stap terug", (Runnable) () -> { lijst.terug(); tip = ""; teken(); }, "Tekst bijhouden", (Runnable) this::kiesTekst, "Klaar", (Runnable) this::bewaar);
        }
        if (!tip.isEmpty()) zeg(tip);
        else if (lezen) zeg("Tik op het getal of de tekst die je wilt bijhouden.");
        else if (!opnemen) zeg(aanmelden ? "Log eerst in, zoals je altijd doet. Je wachtwoord wordt niet bewaard." : "Ben je waar je wilt beginnen? Vanaf nu onthoudt hij wat je doet.");
        else if (n == 0) zeg("Doe nu voor wat hij moet doen, gewoon op de website.");
        else zin.setText(Taal.t(this, n == 1 ? "1 stap" : n + " stappen") + ". " + wat(lijst.laatste()));
    }

    private void beginOpnemen() {
        String u = web.getUrl();
        if (WebtaakRegels.host(u).isEmpty()) return;
        lijst.begin(u);
        opnemen = true;
        tip = "";
        teken();
    }

    private void kiesTekst() {
        lezen = true;
        tip = "";
        teken();
    }

    /** Een stap als zin, zoals web/uitbreidingen/webtaken/zinnen.js. */
    private String wat(Map<String, Object> s) {
        Map<String, Object> w = Json.map(s, "wat");
        String naam = eerste(Json.str(w, "label"), Json.str(w, "tekst"), Json.str(w, "naam")), tekst = eerste(Json.str(s, "tekst"));
        switch (String.valueOf(Json.str(s, "doe"))) {
            case "klik": return Taal.t(this, naam.isEmpty() ? "Tikt op een knop zonder naam" : "Tikt op “" + naam + "”");
            case "vul": return Taal.t(this, naam.isEmpty() ? "Vult in: “" + tekst + "”" : "Vult in bij “" + naam + "”: “" + tekst + "”");
            case "kies": return Taal.t(this, naam.isEmpty() ? "Kiest “" + tekst + "”" : "Kiest bij “" + naam + "”: “" + tekst + "”");
            case "lees": return Taal.t(this, "Houdt “" + Json.str(s, "naam") + "” bij");
            default: return Taal.t(this, "eerste".equals(Json.str(s, "welke")) ? "Haalt het bovenste uit de lijst op" : naam.isEmpty() ? "Haalt een bestand op" : "Haalt “" + naam + "” op");
        }
    }

    private static String eerste(String... l) { for (String s : l) if (s != null && !s.isEmpty()) return s; return ""; }

    @Override public void deed(String soort, String json) { main.post(() -> gedaan(soort, WebtaakRegels.kaart(json))); }

    private void gedaan(String soort, Map<String, Object> w) {
        if (isDestroyed() || bewaart || !opnemen) return;
        tip = "";
        switch (soort) {
            case "geheim": tip = "Een wachtwoord onthoudt hij nooit. Log in voordat je begint met voordoen."; break;
            case "vreemd": tip = "Dit herkent hij de volgende keer niet. Kies liever een knop, een link of een veld."; break;
            case "vraag": echt(w); return;
            default:
                if ("lees".equals(Json.str(w, "doe"))) { lezen = false; noem(w); }
                else erbij(w, null);
        }
        teken();
    }

    private void erbij(Map<String, Object> w, String naam) {
        lijst.erbij(w, naam);
        if (lijst.vol) tip = "Meer dan 60 stappen past niet. Maak er twee taken van.";
    }

    /** Iets wat echt iets verstuurt of wijzigt: eerst vragen, of alleen onthouden. */
    private void echt(Map<String, Object> w) {
        if (vraagt) return;
        vraagt = true;
        String knop = eerste(Json.str(w, "knop"), Json.str(w, "wat", "tekst"));
        new AlertDialog.Builder(this).setMessage(Taal.t(this, "Hiermee verstuurt of wijzigt de website iets: " + knop))
                .setPositiveButton(Taal.t(this, "Ja, doe het"), (d, x) -> { erbij(w, null); blad.js("__wv.door()", null); })
                .setNeutralButton(Taal.t(this, "Alleen onthouden"), (d, x) -> { erbij(w, null); blad.js("__wv.nee()", null); })
                .setNegativeButton(Taal.t(this, "Niet doen"), (d, x) -> blad.js("__wv.nee()", null))
                .setOnDismissListener(d -> { vraagt = false; teken(); }).show();
    }

    private void noem(Map<String, Object> w) {
        EditText naam = new EditText(this);
        naam.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        naam.setHint(Taal.t(this, "Bijvoorbeeld Verbruik"));
        naam.setText(eerste(Json.str(w, "naam")));
        FrameLayout vak = new FrameLayout(this);
        vak.setPadding(dp(22), dp(8), dp(22), 0);
        vak.addView(naam);
        new AlertDialog.Builder(this).setTitle(Taal.t(this, "Hoe noem je dit?")).setMessage(Taal.t(this, "Hier staat nu: " + eerste(Json.str(w, "waarde")))).setView(vak)
                .setNegativeButton(Taal.t(this, "Annuleren"), null)
                .setPositiveButton(Taal.t(this, "Bijhouden"), (d, x) -> { erbij(w, naam.getText().toString()); teken(); }).show();
    }

    @Override public String mag(String url) { return WebtaakRegels.mag(url, null, nooit); }

    @Override public void stuk(String reden) {
        if (isDestroyed()) return;
        tip = reden.equals("verboden") ? "Dit is een bank, een betaalpagina of DigiD. Daar doet hij niets." : "De website reageerde niet.";
        teken();
    }

    @Override public void download(String url, String disposition, String mime) {
        if (isDestroyed() || !opnemen) return;
        // Na de tik die eraan voorafging: die komt van een andere thread.
        main.post(() -> { if (lijst.bestand()) tip = "Dit bestand haalt hij voortaan voor je op."; teken(); });
    }

    /** Bij het voordoen vraagt de website het gewoon aan jou. */
    @Override public boolean bevestig(JsResult r) { return false; }

    private void bewaar() {
        if (lijst.aantal() == 0) { tip = "Doe eerst iets voor, zoals tikken op een knop of een bestand ophalen."; teken(); return; }
        // Een veld waar je nog in staat telt pas mee als je eruit gaat.
        blad.js("(document.activeElement&&document.activeElement.blur(),'ok')", r -> main.postDelayed(this::stuur, 250));
    }

    private void stuur() {
        if (isDestroyed() || bewaart) return;
        bewaart = true;
        knoppen();
        zeg("Bewaren…");
        List<Object> stap = lijst.alles();
        List<String> hosts = new ArrayList<>(blad.hosts);
        new Thread(() -> {
            String fout = null;
            try {
                List<Object> stuur = new ArrayList<>(hosts.subList(0, Math.min(20, hosts.size())));
                api.sendJson("PATCH", "/api/webtaken/" + id, Json.obj("stappen", stap, "domeinen", stuur));
                // Wat deze telefoon later mag: de websites waar je nu zelf was.
                if (!FactuurSites.zetTaak(hier, id, hosts)) fout = "Bewaren lukte niet op deze telefoon.";
            } catch (CloudApi.Refused e) {
                fout = e.getMessage();
            } catch (IOException e) {
                fout = "Je cloud is nu niet bereikbaar. Probeer het straks nog eens.";
            }
            String f = fout;
            main.post(() -> {
                if (isDestroyed()) return;
                if (f == null) { terug = Json.obj("type", "webtaak", "id", id, "voorgedaan", true); finish(); return; }
                bewaart = false;
                getekend = null;
                tip = f;
                teken();
                klok();
            });
        }, "eigen-webtaak-bewaren").start();
    }

    // ───────── Nadoen terwijl je kijkt ─────────

    private void doe(Map<String, Object> taak) {
        if (FactuurSites.taak(hier, id) == null) { zeg("Deze taak is niet op deze telefoon voorgedaan. Doe hem hier eerst een keer voor."); return; }
        stappen = Json.listAt(taak, "stappen");
        if (!WebtaakRun.begin(hier, api, taak, web, this, null)) { zeg("Er loopt al een taak. Wacht tot die klaar is, of sluit hem eerst."); return; }
        run = WebtaakRun.LOPEND.get();
        knoppen("Stoppen", (Runnable) () -> { if (run != null) run.stop(); });
    }

    @Override public void stap(int nr, int van) {
        if (isDestroyed()) return;
        Map<String, Object> s = nr > 1 ? Json.asMap(stappen.get(nr - 1)) : null;
        zin.setText(Taal.t(this, "Stap " + nr + " van " + van) + ". " + (s == null ? "" : wat(s)));
    }

    @Override public void vraag(String tekst, ArrayBlockingQueue<Boolean> antwoord) {
        if (isDestroyed()) { antwoord.offer(false); return; }
        new AlertDialog.Builder(this).setMessage(Taal.t(this, "Hiermee verstuurt of wijzigt de website iets: " + tekst))
                .setPositiveButton(Taal.t(this, "Ja, doe het"), (d, x) -> antwoord.offer(true))
                .setNegativeButton(Taal.t(this, "Niet doen"), (d, x) -> antwoord.offer(false))
                .setOnDismissListener(d -> antwoord.offer(false)).show();
    }

    @Override public void klaar(String reden, int bij, int nieuw, Map<String, Object> gelezen) {
        run = null;
        if (isDestroyed()) return;
        knoppen("Sluiten", (Runnable) this::finish);
        if (reden.equals("nee")) { zeg("Je zei nee, dus hij deed het niet."); return; }
        if (!reden.isEmpty()) { zeg(bij > 0 ? "Hij stopte bij stap " + bij + ". Sluit dit om te zien waarom." : "Dit lukte niet. Sluit dit om te zien waarom."); return; }
        StringBuilder t = new StringBuilder(Taal.t(this, nieuw == 0 ? "Klaar." : nieuw == 1 ? "Klaar, met 1 nieuw bestand." : "Klaar, met " + nieuw + " nieuwe bestanden."));
        for (Map.Entry<String, Object> g : gelezen.entrySet()) t.append('\n').append(g.getKey()).append(": ").append(g.getValue());
        zin.setText(t);
    }

    // ───────── Weg ─────────

    @Override
    public void onBackPressed() {
        if (blad != null && web.canGoBack()) { web.goBack(); return; }
        if (lijst.aantal() == 0 || bewaart) { super.onBackPressed(); return; }
        new AlertDialog.Builder(this).setMessage(Taal.t(this, "Stoppen met voordoen? Wat je net voordeed wordt dan niet bewaard."))
                .setPositiveButton(Taal.t(this, "Stoppen"), (d, x) -> finish()).setNegativeButton(Taal.t(this, "Verder"), null).show();
    }

    @Override
    protected void onDestroy() {
        open = false;
        main.removeCallbacksAndMessages(null);
        if (run != null) run.stop();
        if (blad != null) blad.sluit(false);
        WebView w = web;
        if (w != null) new Handler(Looper.getMainLooper()).postDelayed(w::destroy, 1500); // de taak ruimt eerst op
        super.onDestroy();
    }
}
