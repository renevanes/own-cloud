package nl.eigencloud.app;

import android.app.Activity;
import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Serveert de schermen die in de app zitten (beheerconsole, startscherm) op een vast https-adres, zodat
 * JavaScript-modules en lettertypen werken zoals op de computer. Niets hiervan gaat over het netwerk.
 */
final class Assets {
    private Assets() {}

    static final String ORIGIN = "https://appassets.androidplatform.net";

    /**
     * Een WebView als inhoud van {@code a}, met dezelfde veilige instellingen voor elk scherm van de app: JavaScript en
     * opslag aan, geen toegang tot bestanden op de telefoon, video pas na een tik, en "EigenCloudApp/versie" in de
     * User-Agent (zo weet je cloud dat de app vraagt).
     */
    static WebView webView(Activity a) {
        WebView web = new WebView(a);
        a.setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " EigenCloudApp/" + BuildConfig.VERSION_NAME + " (" + CloudLogin.label() + ")"); // zo herkent de cloud dezelfde telefoon
        return web;
    }

    static boolean ours(Uri u) {
        return u != null && "https".equals(u.getScheme()) && "appassets.androidplatform.net".equals(u.getHost());
    }

    /** Zelfde regel als op de server (src/server.ts); hier mag de pagina ook zelf niets ophalen, dat doet KluisActivity. */
    private static final String KLUIS_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; "
            + "font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'";

    private static final Map<String, String> TYPES = new HashMap<>();
    static {
        TYPES.put("html", "text/html");
        TYPES.put("js", "text/javascript");
        TYPES.put("mjs", "text/javascript");
        TYPES.put("css", "text/css");
        TYPES.put("svg", "image/svg+xml");
        TYPES.put("png", "image/png");
        TYPES.put("webp", "image/webp");
        TYPES.put("json", "application/json");
        TYPES.put("woff2", "font/woff2");
        TYPES.put("txt", "text/plain");
        TYPES.put("wasm", "application/wasm");
    }

    /**
     * De terugveeg of terugknop. De pagina doet zelf één stap terug als zij dat kan (window.__eigenBack: "true"), of zegt dat je
     * bij het begin bent ("false": weg). Kent zij de vraag niet (het inlogscherm, een oudere cloud), dan een pagina terug.
     */
    static void terug(WebView web, Runnable weg) {
        web.evaluateJavascript("window.__eigenBack ? String(window.__eigenBack()) : 'null'", v -> {
            if ("\"true\"".equals(v)) return;
            if (!"\"false\"".equals(v) && web.canGoBack()) web.goBack();
            else weg.run();
        });
    }

    static WebResourceResponse serve(Context c, Uri u) {
        String path = u.getPath() == null || u.getPath().equals("/") ? "/index.html" : u.getPath();
        if (path.contains("..")) return notFound();
        if (path.startsWith("/taal/kies/")) return Taal.kies(c, path.substring("/taal/kies/".length())) ? antwoord("{\"ok\":true}") : notFound();
        String ext = path.substring(path.lastIndexOf('.') + 1);
        String type = TYPES.containsKey(ext) ? TYPES.get(ext) : "application/octet-stream";
        try {
            InputStream in = open(c, path);
            if (path.equals("/shared/tokens.css")) in = metThema(c, in);
            else if (ext.equals("html")) in = metSkin(c, in);
            WebResourceResponse r = new WebResourceResponse(type, type.startsWith("text/") || type.endsWith("json") || type.endsWith("xml") ? "utf-8" : null, in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            h.put("Content-Security-Policy", path.startsWith("/kluis/") ? KLUIS_CSP : "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'");
            r.setResponseHeaders(h);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    /** Elk scherm haalt zijn kleuren uit tokens.css; het thema van je cloud komt daar direct achteraan. */
    private static InputStream metThema(Context c, InputStream tokens) throws IOException {
        String css = ThemaRegel.css(Prefs.str(c, Prefs.THEMA));
        if (css.isEmpty()) return tokens;
        return new java.io.SequenceInputStream(new java.io.SequenceInputStream(tokens, open(c, "/shared/letters.css")), new java.io.ByteArrayInputStream(css.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private static InputStream metSkin(Context c, InputStream pagina) throws IOException {
        String thema = Prefs.str(c, Prefs.THEMA);
        if (thema == null || thema.isEmpty()) return pagina;
        java.nio.charset.Charset utf8 = java.nio.charset.StandardCharsets.UTF_8;
        java.io.ByteArrayOutputStream alles = new java.io.ByteArrayOutputStream();
        byte[] stuk = new byte[8192];
        try (InputStream in = pagina) { for (int n; (n = in.read(stuk)) > 0; ) alles.write(stuk, 0, n); }
        return new java.io.ByteArrayInputStream(ThemaRegel.pagina(new String(alles.toByteArray(), utf8), thema).getBytes(utf8));
    }

    /** Het scherm in de taal van de app; wat daar niet bij staat (opmaak, lettertypen) is voor elke taal hetzelfde. */
    private static InputStream open(Context c, String path) throws IOException {
        String taal = Taal.nu(c);
        if (!taal.equals("nl")) {
            try { return c.getAssets().open("www-" + taal + path); } catch (IOException e) { /* geen eigen versie */ }
        }
        return c.getAssets().open("www" + path);
    }

    private static WebResourceResponse antwoord(String json) {
        return new WebResourceResponse("application/json", "utf-8", new java.io.ByteArrayInputStream(json.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private static WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }
}
