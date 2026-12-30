package nl.eigencloud.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.net.http.SslError;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import nl.eigencloud.core.Bytes;

/**
 * De website van een webtaak: bij het voordoen ({@link WebtaakActivity}) en bij het nadoen ({@link WebtaakRun}). Eén pagina tegelijk; een nieuw venster
 * gaat in dezelfde pagina verder. Alles hier loopt op de hoofdthread.
 */
final class WebtaakBlad {
    interface Baas {
        /** "" als de website hierheen mag, anders de reden waarom niet. */
        String mag(String url);
        void stuk(String reden);
        void download(String url, String disposition, String mime);
        /** "Weet je het zeker?" van de website. {@code false}: laat Android het zelf vragen. */
        boolean bevestig(JsResult r);
        /** Wat iemand voordeed. Komt op een andere thread. */
        default void deed(String soort, String json) {}
        /** Een bestand dat de pagina zelf maakte. Komt op een andere thread. */
        default void bestand(String dataUrl, String naam) {}
    }

    private static volatile String code;
    final WebView web;
    final String agent;
    /** Waar de website kwam. */
    final Set<String> hosts = new LinkedHashSet<>();
    /** Is er een pagina onderweg? */
    volatile boolean laadt;
    private final Context c;
    private final Baas baas;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String sleutel = Bytes.hex(Bytes.random(16));
    private final List<WebView> kinderen = new ArrayList<>();
    private int zonderSlot;
    private boolean dicht;

    /** {@code zicht} is de webweergave op het scherm, of null op de achtergrond. */
    @SuppressLint("SetJavaScriptEnabled")
    WebtaakBlad(Context c, WebView zicht, boolean breed, Baas baas) {
        this.c = c;
        this.baas = baas;
        proef(c);
        web = zicht != null ? zicht : new WebView(Clouds.telefoon(c));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        agent = WebtaakRegels.agent(s.getUserAgentString(), breed);
        s.setUserAgentString(agent);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, ua, disposition, mime, length) -> { laadt = false; if (!dicht) baas.download(url, disposition, mime); });
        web.addJavascriptInterface(new Brug(), "WtBrug");
        if (zicht == null) { // een vaste maat, anders tekenen sommige websites niets
            web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
            web.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(2200, View.MeasureSpec.EXACTLY));
            web.layout(0, 0, 1080, 2200);
            web.onResume();
            web.resumeTimers();
        }
    }

    void laad(String url) {
        if (dicht || !mag(url)) return;
        laadt = true;
        web.loadUrl(url);
    }

    /** Iets uitvoeren in de pagina, naast de scripts van webtaken. {@code daarna} krijgt de tekst die eruit kwam, of "" als de pagina er niet is. */
    void js(String wat, ValueCallback<String> daarna) {
        if (dicht) { if (daarna != null) daarna.onReceiveValue(""); return; }
        web.evaluateJavascript(code(c).replace("__SLEUTEL__", sleutel) + "\n;" + wat, v -> { if (daarna != null) daarna.onReceiveValue(FactuurRun.waarde(v)); });
    }

    void sluit(boolean weg) {
        if (dicht) return;
        dicht = true;
        main.removeCallbacksAndMessages(null);
        CookieManager.getInstance().flush();
        for (WebView k : kinderen) k.destroy();
        kinderen.clear();
        web.removeJavascriptInterface("WtBrug");
        web.stopLoading();
        if (weg) web.destroy();
    }

    /** De scripts uit hulp/, dezelfde als op je server. */
    private static String code(Context c) {
        if (code == null) try { code = lees(c, "www/webtaak-robot.js") + "\n;" + lees(c, "www/webtaak-voordoen.js"); } catch (IOException e) { return ""; }
        return code;
    }

    /** De proefversie van de app (test/toestel) mag naar een nagebootste website op de telefoon zelf. */
    static void proef(Context c) { WebtaakRegels.proef = (c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0; }

    static String lees(Context c, String pad) throws IOException {
        try (InputStream in = c.getAssets().open(pad)) { return new String(Bytes.readAll(in), StandardCharsets.UTF_8); }
    }

    private boolean mag(String url) {
        if (url == null) return false;
        // Zonder slot: dezelfde pagina, maar dan met https.
        if (url.regionMatches(true, 0, "http://", 0, 7) && WebtaakRegels.host(url).isEmpty()) {
            if (++zonderSlot <= 5) main.post(() -> laad("https" + url.substring(4))); else baas.stuk("website");
            return false;
        }
        if (WebtaakRegels.host(url).isEmpty()) return false; // geen andere apps openen
        String nee = baas.mag(url);
        if (!nee.isEmpty()) { laadt = false; baas.stuk(nee); return false; }
        hosts.add(WebtaakRegels.host(url));
        return true;
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String url = r.getUrl().toString();
            return r.isForMainFrame() ? !mag(url) : WebtaakRegels.host(url).isEmpty();
        }

        @Override public void onPageStarted(WebView v, String url, Bitmap icoon) {
            if (dicht || url == null || url.startsWith("about:")) return;
            if (!mag(url)) { v.stopLoading(); return; }
            laadt = true;
            js("0", null);
        }

        @Override public void onPageFinished(WebView v, String url) {
            laadt = false;
            js("0", null);
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (!r.isForMainFrame()) return;
            laadt = false;
            int f = e.getErrorCode();
            if (f == ERROR_HOST_LOOKUP || f == ERROR_CONNECT || f == ERROR_TIMEOUT || f == ERROR_IO) baas.stuk("website");
        }

        @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) {
            h.cancel();
            if (e.getUrl() != null && e.getUrl().equals(v.getUrl())) baas.stuk("website");
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            baas.stuk("website");
            return true; // anders stopt de hele app
        }
    }

    /** Een nieuw venster van de website: het adres opvangen en in dezelfde pagina verdergaan. */
    private final class Chrome extends WebChromeClient {
        @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean gebaar, Message msg) {
            if (dicht) return false;
            WebView kind = new WebView(c);
            kinderen.add(kind);
            kind.getSettings().setAllowFileAccess(false);
            kind.getSettings().setAllowContentAccess(false);
            kind.setWebViewClient(new Kind());
            kind.setDownloadListener((url, ua, disposition, mime, length) -> { if (!dicht) baas.download(url, disposition, mime); weg(kind); });
            ((WebView.WebViewTransport) msg.obj).setWebView(kind);
            msg.sendToTarget();
            main.postDelayed(() -> weg(kind), 30_000);
            return true;
        }

        @Override public boolean onJsConfirm(WebView v, String url, String m, JsResult r) { return baas.bevestig(r); }

        /** Op de achtergrond is er niemand om iets weg te tikken. */
        @Override public boolean onJsAlert(WebView v, String url, String m, JsResult r) { if (v.isAttachedToWindow()) return false; r.confirm(); return true; }

        @Override public boolean onJsPrompt(WebView v, String url, String m, String d, JsPromptResult r) { if (v.isAttachedToWindow()) return false; r.cancel(); return true; }

        @Override public boolean onJsBeforeUnload(WebView v, String url, String m, JsResult r) { r.confirm(); return true; }
    }

    private void weg(WebView kind) { main.post(() -> { if (kinderen.remove(kind)) kind.destroy(); }); }

    private final class Kind extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { vang(v, r.getUrl().toString()); return true; }

        @Override public void onPageStarted(WebView v, String url, Bitmap icoon) { if (url != null && !url.startsWith("about:")) { v.stopLoading(); vang(v, url); } }

        private void vang(WebView v, String url) { if (kinderen.contains(v)) { weg(v); laad(url); } }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { weg(v); return true; }
    }

    /** Alleen voor de scripts uit hulp/: die kennen de sleutel, de website niet. */
    private final class Brug {
        @JavascriptInterface
        public void zeg(String wie, String soort, String json) { if (sleutel.equals(wie) && soort != null && json != null && json.length() < 100_000) baas.deed(soort, json); }

        @JavascriptInterface
        public void bestand(String wie, String dataUrl, String naam) { if (sleutel.equals(wie) && dataUrl != null) baas.bestand(dataUrl, naam == null ? "" : naam); }
    }
}
