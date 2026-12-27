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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.ConsoleApi;
import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;
import nl.eigencloud.core.Rekenbrug;

/**
 * Draait de console-code van de computer (src/console/telefoon.ts, gebundeld als kern.js in de app) in een onzichtbare webweergave.
 * Die kan zelf nergens bij: geen internet, geen bestanden, geen andere pagina. Verbinden en rekenen met sleutels doet deze klasse.
 * Er komt niets van je cloud of van internet in te staan, dus het werkt ook als de cloud weg is.
 */
final class JsKern implements ConsoleApi.Kern {
    private static final int WACHT_S = 90;
    private final Context c;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService draden = Executors.newCachedThreadPool();
    private final AtomicInteger teller = new AtomicInteger();
    private final Map<Integer, CompletableFuture<String>> wacht = new ConcurrentHashMap<>();
    private CompletableFuture<WebView> web;
    private List<Object> routes;

    JsKern(Context c) { this.c = c.getApplicationContext(); }

    /** Welke vragen de gedeelde code beantwoordt; het lijstje maakt scripts/telefoonkern.mjs bij het bouwen. */
    @Override public synchronized boolean kent(String key) {
        if (routes == null) {
            try (java.io.InputStream in = c.getAssets().open("www/kern-routes.json")) { routes = Json.asList(Json.parse(Bytes.utf8(Bytes.readAll(in)))); }
            catch (IOException e) { throw new IllegalStateException(e); }
        }
        return routes.contains(key);
    }

    @Override public Map<String, Object> vraag(String method, String path, Map<String, Object> body, Map<String, Object> config, Object launch) throws IOException {
        int nr = teller.incrementAndGet();
        CompletableFuture<String> f = new CompletableFuture<>();
        wacht.put(nr, f);
        String vraag = Json.stringify(Json.obj("method", method, "path", path, "body", body, "config", config, "launch", launch));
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
    private synchronized void weg(CompletableFuture<WebView> f) { if (web == f) web = null; }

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
        public void klaar(int nr, String json) {
            CompletableFuture<String> f = wacht.get(nr);
            if (f != null) f.complete(json);
        }

        @JavascriptInterface
        public void http(int nr, String json) {
            draden.execute(() -> {
                Map<String, Object> uit;
                try {
                    Map<String, Object> v = Json.parseObject(json), h = Json.map(v, "headers");
                    Map<String, String> kop = new LinkedHashMap<>();
                    if (h != null) for (Map.Entry<String, Object> e : h.entrySet()) kop.put(e.getKey(), String.valueOf(e.getValue()));
                    String body = Json.str(v, "body"), url = Json.str(v, "url");
                    if (url == null || !url.matches("https?://.*")) throw new IOException("Ongeldig adres");
                    Http.Response r = Http.request(Json.str(v, "method"), url, kop, body == null ? null : Bytes.fromBase64(body), Json.num(v, "ms").intValue());
                    uit = Json.obj("status", (long) r.status, "headers", new LinkedHashMap<String, Object>(r.headers), "body", Bytes.base64(r.body));
                } catch (IOException | RuntimeException e) {
                    uit = Json.obj("fout", e.getMessage() == null ? "Geen verbinding" : e.getMessage());
                }
                String s = Json.stringify(uit);
                main.post(() -> w.evaluateJavascript("__kernAntwoord(" + nr + "," + s + ")", null));
            });
        }
    }
}
