package nl.eigencloud.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.ConsoleApi;
import nl.eigencloud.core.Json;
import nl.eigencloud.core.Rekenbrug;
import nl.eigencloud.core.Webbrug;

/**
 * Draait de console-code van de computer (src/console/telefoon.ts, gebundeld als kern.js in de app) in een onzichtbare webweergave.
 * Die kan zelf nergens bij: geen internet, geen bestanden, geen andere pagina. Verbinden en rekenen met sleutels doet deze klasse.
 * Er komt niets van je cloud of van internet in te staan, dus het werkt ook als de cloud weg is.
 */
final class JsKern implements ConsoleApi.Kern {
    /** Ruim: opslag maken of opruimen bij een aanbieder kan minuten duren. Stopt de webweergave, dan breekt de vraag meteen af. */
    private static final int WACHT_S = 600;
    private final Context c;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService draden = Executors.newCachedThreadPool();
    private final AtomicInteger teller = new AtomicInteger();
    private final Map<Integer, CompletableFuture<String>> wacht = new ConcurrentHashMap<>();
    /** Waar de kluis zit; blijft gelden voor wat er na een antwoord nog doorloopt. */
    private volatile ConsoleApi.Bewaar bewaar;
    private CompletableFuture<WebView> web;
    private Map<String, Object> routes;
    /** Er loopt een overstap in de webweergave. */
    private volatile boolean bezig;
    private final Webbrug webbrug;
    /** Krijgt het adres van een cloud die net gestart en bereikbaar is. */
    private final Consumer<String> wakker;

    JsKern(Context c, Consumer<String> wakker) {
        this.c = c.getApplicationContext();
        this.wakker = wakker;
        webbrug = new Webbrug(new java.io.File(c.getCacheDir(), "overzetten"));
    }

    /** Welke vragen de gedeelde code beantwoordt; het lijstje maakt scripts/telefoonkern.mjs bij het bouwen. */
    private synchronized List<Object> routes(String welke) {
        if (routes == null) {
            try (java.io.InputStream in = c.getAssets().open("www/kern-routes.json")) { routes = Json.parseObject(Bytes.utf8(Bytes.readAll(in))); }
            catch (IOException e) { throw new IllegalStateException(e); }
        }
        return Json.listAt(routes, welke);
    }

    @Override public List<Object> open() { return routes("open"); }

    @Override public List<Object> slot() { return routes("slot"); }

    @Override public boolean bezig() { return bezig; }

    @Override public Map<String, Object> vraag(Map<String, Object> v, ConsoleApi.Bewaar b) throws IOException {
        bewaar = b;
        int nr = teller.incrementAndGet();
        CompletableFuture<String> f = new CompletableFuture<>();
        wacht.put(nr, f);
        String vraag = Json.stringify(v);
        try {
            WebView w = start().get(20, TimeUnit.SECONDS);
            main.post(() -> w.evaluateJavascript("__kernVraag(" + nr + "," + vraag + ")", null));
            return Json.parseObject(f.get(WACHT_S, TimeUnit.SECONDS));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Onderbroken", e);
        } catch (TimeoutException e) {
            throw new IOException("Dit duurde te lang. Probeer het nog eens.", e);
        } catch (java.util.concurrent.ExecutionException e) {
            throw new IOException("Dit lukte niet op deze telefoon", e);
        } finally {
            wacht.remove(nr);
        }
    }

    private synchronized CompletableFuture<WebView> start() {
        if (web == null) {
            CompletableFuture<WebView> f = web = new CompletableFuture<>();
            main.post(() -> {
                try { laad(f); } catch (RuntimeException e) { f.completeExceptionally(e); weg(f); }
            });
        }
        return web;
    }

    /** De volgende vraag begint met een verse webweergave. */
    private synchronized void weg(CompletableFuture<WebView> f) {
        if (web != f) return;
        web = null;
        bezig = false;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void laad(CompletableFuture<WebView> f) {
        WebView w = new WebView(c);
        w.getSettings().setJavaScriptEnabled(true);
        w.getSettings().setAllowFileAccess(false);
        w.getSettings().setAllowContentAccess(false);
        w.getSettings().setBlockNetworkLoads(true);
        w.addJavascriptInterface(new Brug(w), "EigenKern");
        w.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                boolean mag = Assets.ours(u) && ("/kern.html".equals(u.getPath()) || "/kern.js".equals(u.getPath()));
                return mag ? Assets.serve(c, u) : new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
            }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }

            @Override public void onPageFinished(WebView v, String url) { f.complete(v); }

            /** Android ruimt het proces van een webweergave soms op; zonder dit stopt de hele app mee. */
            @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                weg(f);
                for (CompletableFuture<String> x : wacht.values()) x.completeExceptionally(new IOException("Gestopt"));
                v.destroy();
                return true;
            }
        });
        w.loadUrl(Assets.ORIGIN + "/kern.html");
    }

    /** Wat src/console/telefoon/brug.ts kan aanroepen. Alleen deze webweergave heeft dit object. */
    private final class Brug {
        private final WebView w;

        Brug(WebView w) { this.w = w; }

        @JavascriptInterface
        public String reken(String wat, String json) { return Rekenbrug.reken(wat, json); }

        @JavascriptInterface
        public String bewaar(int nr, String json) {
            Map<String, Object> uit;
            try {
                Map<String, Object> b = Json.parseObject(json);
                uit = Json.obj("nu", bewaar.bewaar(Json.map(b, "was"), Json.map(b, "nieuw")));
            } catch (IOException | RuntimeException e) {
                uit = Json.obj("fout", e.getMessage() == null ? "Bewaren in de kluis lukte niet" : e.getMessage());
            }
            return Json.stringify(uit);
        }

        @JavascriptInterface
        public void bezig(boolean aan) { bezig = aan; }

        @JavascriptInterface
        public void wakker(String url) { main.post(() -> wakker.accept(url)); }

        @JavascriptInterface
        public void weg(int id) { webbrug.weg(id); }

        @JavascriptInterface
        public void klaar(int nr, String json) {
            CompletableFuture<String> f = wacht.get(nr);
            if (f != null) f.complete(json);
        }

        @JavascriptInterface
        public void http(int nr, String json) { draden.execute(() -> antwoord(nr, webbrug.http(nr, json))); }

        @JavascriptInterface
        public void mail(int nr, String json) { draden.execute(() -> antwoord(nr, Rekenbrug.mail(json))); }

        private void antwoord(int nr, Map<String, Object> uit) {
            String s = Json.stringify(uit);
            main.post(() -> w.evaluateJavascript("__kernAntwoord(" + nr + "," + s + ")", null));
        }
    }
}
