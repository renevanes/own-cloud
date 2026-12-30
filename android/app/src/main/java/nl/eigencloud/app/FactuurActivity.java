package nl.eigencloud.app;

import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.IOException;
import java.util.Map;

import nl.eigencloud.core.Json;

/** Meekijken bij het ophalen van facturen: je ziet de website, en logt zelf in als dat nodig is. Bovenaan staat wat er gebeurt. */
public final class FactuurActivity extends Scherm {
    static final String EXTRA_ID = "id";
    static volatile boolean open;
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextView balk;
    private Button knop;
    /** Bij welke website je net was, voor het scherm van de cloud als je terugkomt. */
    private static volatile String terug;
    private WebView web;
    private boolean zonder;
    private FactuurRun run;

    /** Eén keer: de website waar je net was, of null. */
    static String terug() { String t = terug; terug = null; return t; }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        String id = getIntent().getStringExtra(EXTRA_ID);
        Context hier = Clouds.vast(this);
        CloudApi api = CloudApi.fromApp(hier);
        if (id == null || api == null) { finish(); return; }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        int ruimte = (int) (14 * getResources().getDisplayMetrics().density);
        LinearLayout vak = new LinearLayout(this);
        vak.setOrientation(LinearLayout.VERTICAL);
        balk = new TextView(this);
        balk.setPadding(ruimte, ruimte, ruimte, ruimte);
        balk.setTextSize(16);
        balk.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        web = new WebView(this);
        knop = new Button(this);
        knop.setAllCaps(false);
        knop.setVisibility(View.GONE);
        LinearLayout.LayoutParams maat = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        maat.setMargins(ruimte, 0, ruimte, ruimte / 2);
        vak.addView(balk, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        vak.addView(knop, maat);
        vak.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(vak);
        zeg("Even kijken…");
        open = true;
        terug = id;
        new Thread(() -> {
            Map<String, Object> site = null;
            try { site = Json.asMap(api.getOrNull("/api/inkoop-websites/" + id + "/werk")); } catch (IOException e) { /* hieronder */ }
            Map<String, Object> werk = site;
            FactuurSites.Gegevens geheim = FactuurSites.van(hier, id);
            main.post(() -> {
                if (isDestroyed()) return;
                if (werk == null) { zeg("Je cloud is nu niet bereikbaar. Probeer het straks nog eens."); return; }
                if (!FactuurRun.begin(hier, api, werk, geheim, web, this::klaar)) { zeg("Er worden al facturen opgehaald. Probeer het over een paar minuten nog eens."); return; }
                run = FactuurRun.LOPEND.get();
                zonder = geheim == null;
                volg();
            });
        }, "eigen-meekijken").start();
    }

    private void zeg(String tekst) { balk.setText(Taal.t(this, tekst)); }

    private void toon(String tekst, Runnable tik) {
        knop.setText(Taal.t(this, tekst));
        knop.setOnClickListener(v -> tik.run());
        knop.setVisibility(View.VISIBLE);
    }

    private void volg() {
        if (run == null) return;
        balk.setText(run.stand());
        if (run.wachtOpJou()) toon("Ik ben ingelogd", run::ikBenIngelogd); else knop.setVisibility(View.GONE);
        main.postDelayed(this::volg, 500);
    }

    private void klaar(String reden, int nieuw) {
        FactuurRun r = run;
        run = null;
        // Je logde zelf in en dat lukte: vanaf nu haalt de app ze ook op zonder dat je kijkt, zolang de website je ingelogd houdt.
        if (r != null && zonder && r.ingelogd) { Context hier = Clouds.vast(this); new Thread(() -> FactuurSites.zelf(hier, r.id, r.domeinen()), "eigen-website-zelf").start(); }
        if (isDestroyed()) return;
        knop.setVisibility(View.GONE);
        if (r != null && !reden.isEmpty() && !"gestopt".equals(reden)) toon("Verslag bekijken", () -> verslag(r.verslag()));
        if (!reden.isEmpty() && nieuw == 0) { zeg("Dit lukte niet. In je cloud zie je wat je kunt doen. Ga terug om dit te sluiten."); return; }
        if (!reden.isEmpty()) { zeg(nieuw == 1 ? "Eén nieuwe factuur staat in je cloud, maar niet alles lukte." : nieuw + " nieuwe facturen staan in je cloud, maar niet alles lukte."); return; }
        zeg(nieuw == 0 ? "Klaar. Er waren geen nieuwe facturen." : nieuw == 1 ? "Klaar. Eén nieuwe factuur staat in je cloud." : "Klaar. " + nieuw + " nieuwe facturen staan in je cloud.");
        main.postDelayed(this::finish, 2500);
    }

    /** Hoe het ging, om door te geven als het op een website niet lukt. Je ziet eerst zelf wat erin staat. */
    private void verslag(String tekst) {
        TextView t = new TextView(this);
        int ruimte = (int) (20 * getResources().getDisplayMetrics().density);
        t.setPadding(ruimte, ruimte / 2, ruimte, 0);
        t.setTextSize(13);
        t.setText(tekst);
        ScrollView rol = new ScrollView(this);
        rol.addView(t);
        new AlertDialog.Builder(this).setTitle(Taal.t(this, "Zo ging het")).setMessage(Taal.t(this, "Hier staan ook de namen van knoppen op de website. Kijk of er niets bij zit wat je niet wilt delen.")).setView(rol).setNegativeButton(Taal.t(this, "Sluiten"), null).setPositiveButton(Taal.t(this, "Kopiëren"), (d, w) -> {
            ClipboardManager k = getSystemService(ClipboardManager.class);
            if (k != null) k.setPrimaryClip(ClipData.newPlainText("verslag", tekst));
        }).show();
    }

    /** Terug is een pagina terug zolang je zelf inlogt; anders stop je ermee. */
    @Override
    public void onBackPressed() {
        if (run != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        open = false;
        main.removeCallbacksAndMessages(null);
        if (run != null) run.stop();
        WebView w = web;
        if (w != null) new Handler(Looper.getMainLooper()).postDelayed(w::destroy, 1000); // de run ruimt eerst op
        super.onDestroy();
    }
}
