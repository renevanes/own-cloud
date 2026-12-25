package nl.eigencloud.app;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.LinearLayout;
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
    private WebView web;
    private FactuurRun run;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        String id = getIntent().getStringExtra(EXTRA_ID);
        android.content.Context hier = Clouds.vast(this);
        CloudApi api = CloudApi.fromApp(hier);
        if (id == null || api == null) { finish(); return; }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        int ruimte = (int) (14 * getResources().getDisplayMetrics().density);
        LinearLayout vak = new LinearLayout(this);
        vak.setOrientation(LinearLayout.VERTICAL);
        balk = new TextView(this);
        balk.setPadding(ruimte, ruimte, ruimte, ruimte);
        balk.setTextSize(16);
        balk.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
        web = new WebView(this);
        vak.addView(balk, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        vak.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(vak);
        zeg("Even kijken…");
        open = true;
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
                volg();
            });
        }, "eigen-meekijken").start();
    }

    private void zeg(String tekst) { balk.setText(Taal.t(this, tekst)); }

    private void volg() {
        if (run == null) return;
        balk.setText(run.stand());
        main.postDelayed(this::volg, 500);
    }

    private void klaar(String reden, int nieuw) {
        run = null;
        if (isDestroyed()) return;
        if (!reden.isEmpty() && nieuw == 0) { zeg("Dit lukte niet. In je cloud zie je wat je kunt doen. Ga terug om dit te sluiten."); return; }
        zeg(nieuw == 0 ? "Klaar. Er waren geen nieuwe facturen." : nieuw == 1 ? "Klaar. Eén nieuwe factuur staat in je cloud." : "Klaar. " + nieuw + " nieuwe facturen staan in je cloud.");
        main.postDelayed(this::finish, 2500);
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
