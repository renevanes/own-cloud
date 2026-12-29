package nl.eigencloud.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import nl.eigencloud.core.ConsoleApi;
import nl.eigencloud.core.Json;

/**
 * De beheerconsole op de telefoon: zelf je cloud opzetten bij Hetzner, Scaleway of UpCloud, opslag en DNS
 * koppelen, starten, laten slapen en wekken. De schermen en de code zijn dezelfde als op de computer
 * ({@link ConsoleBackend}). Je sleutels staan versleuteld op deze telefoon.
 */
public final class ConsoleActivity extends Scherm {
    private WebView web;
    private ConsoleApi backend;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Handler main = new Handler(Looper.getMainLooper());

    /** Route van de console om mee te openen, bijv. "#aanbieder" (Je dienst / aanbieder worden). */
    static final String EXTRA_HASH = "consoleHash";
    private static final String ROUTES = "^#(aanbieder(/[a-z]{1,20})?|jij|abonnement|hulpvraag|bladproef|ophalen/[a-z0-9.:-]{3,120}/[A-Z0-9]{10})$";

    static void open(Context c) { c.startActivity(new Intent(c, ConsoleActivity.class)); }

    /** De console op een route openen; alleen "#aanbieder", "#aanbieder/<onderdeel>", "#jij" (toch een eigen cloud), "#abonnement", "#hulpvraag", "#bladproef" (klopt je herstelblad?) en "#ophalen/<adres>/<code>" (je draaiende cloud in Beheer). */
    static void open(Context c, String hash) {
        Intent i = new Intent(c, ConsoleActivity.class);
        if (hash != null && hash.matches(ROUTES)) i.putExtra(EXTRA_HASH, hash);
        c.startActivity(i);
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        // Geen schermafbeeldingen of voorbeeld in "recente apps": hier staan je herstelsleutel en API-tokens.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        backend = ConsoleBackend.get(this);
        backend.taal = Taal.nu(this);
        updateBiometricState(true);
        web = Assets.webView(this);
        web.setWebChromeClient(new WebChromeClient() {
            /** Een foto van de code op het herstelblad (web-console/blad.js). */
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                fotoKlaar(null);
                fotoVraag = cb;
                if (params.isCaptureEnabled() && (foto = ScanFoto.maak(ConsoleActivity.this, REQ_CAMERA)) != null) return true; // zonder camera-app: gewoon een foto kiezen
                try {
                    startActivityForResult(params.createIntent(), REQ_FOTO);
                } catch (RuntimeException e) {
                    fotoVraag = null;
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return Assets.ours(r.getUrl()) ? Assets.serve(ConsoleActivity.this, r.getUrl()) : null;
            }

            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { currentUrl = url == null ? "" : url; }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (Assets.ours(r.getUrl())) return false;
                openExternal(r.getUrl());
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "EigenNative");
        if (b != null) web.restoreState(b);
        else {
            String hash = getIntent().getStringExtra(EXTRA_HASH);
            web.loadUrl(Assets.ORIGIN + "/index.html" + (hash != null && hash.matches(ROUTES) ? hash : ""));
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    private static final int REQ_PAY = 7, REQ_FOTO = 8, REQ_CAMERA = 9;
    private ValueCallback<Uri[]> fotoVraag;
    /** De foto van het herstelblad: er staat alles op om je cloud te openen, dus hij gaat weg zodra dit scherm sluit of er een nieuwe komt. */
    private Uri foto;

    private void fotoKlaar(Uri u) {
        if (fotoVraag != null) fotoVraag.onReceiveValue(u == null ? null : new Uri[] { u });
        fotoVraag = null;
        if (u == null && foto != null) { ScanFoto.weg(this, foto); foto = null; }
    }

    private volatile boolean wasUnlocked, autoBio = true;
    private WebView printView;

    @Override
    protected void onPause() {
        super.onPause();
        UpdateCheck.paused(this);
        wasUnlocked = backend.unlocked();
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        if (req == REQ_PAY) paid();
        if (req == REQ_CAMERA) fotoKlaar(result == RESULT_OK && foto != null && ScanFoto.gemaakt(this, foto) ? foto : null);
        if (req == REQ_FOTO) fotoKlaar(result == RESULT_OK && data != null ? data.getData() : null);
    }

    /** Terug van betalen (in de app of via een bank-app en de browser): de console werkt de status bij. */
    private void paid() { web.evaluateJavascript("window.__eigenPaid && window.__eigenPaid()", null); }

    @Override
    protected void onResume() {
        super.onResume();
        paid();
        UpdateCheck.resumed(this);
        // Is de kluis intussen op slot gegaan (15 minuten niets gedaan)? Dan meteen het slotscherm.
        if (wasUnlocked && !backend.unlocked()) { autoBio = true; web.reload(); }
    }

    @Override
    public void onBackPressed() {
        // Eerst de console zelf (zelfde als de pijl bovenin: Vorige stap, Terug, een venster sluiten); op het
        // beginscherm zegt hij "false" en gaat Android gewoon terug.
        web.evaluateJavascript("window.__eigenBack ? String(window.__eigenBack()) : 'false'", v -> {
            if ("\"true\"".equals(v) || "true".equals(v)) return;
            if (web.canGoBack()) web.goBack();
            else super.onBackPressed();
        });
    }

    @Override
    protected void onDestroy() {
        if (foto != null) ScanFoto.weg(this, foto);
        pool.shutdown();
        web.destroy();
        super.onDestroy();
    }

    private void updateBiometricState(boolean auto) {
        backend.biometric = Json.obj("available", Biometrics.available(this), "enrolled", Biometrics.enrolled(this, Biometrics.BEHEER), "auto", auto);
        Biometrics.BEHEER.fallback = backend.vault.lockedWithKey() ? "herstelsleutel" : "wachtwoordzin";
    }

    private void openExternal(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (RuntimeException ignored) { /* geen browser */ }
    }

    private void reply(int id, int status, String body) {
        main.post(() -> web.evaluateJavascript("window.__eigenReply(" + id + "," + status + "," + Json.quote(Taal.van(this).json(body, true)) + ")", null));
    }

    /** Wat de schermen van de console kunnen aanroepen (alleen vanaf de eigen pagina's van de app). */
    final class Bridge {
        @JavascriptInterface
        public void call(int id, String method, String path, String body) {
            if (!onOurPage()) return;
            if ("POST".equals(method) && "/api/unlock/biometric".equals(path)) { biometricUnlock(id); return; }
            if ("POST".equals(method) && "/api/biometric/enroll".equals(path)) { biometricEnroll(id); return; }
            pool.execute(() -> {
                if ("GET".equals(method) && "/api/state".equals(path)) { updateBiometricState(autoBio); autoBio = false; }
                ConsoleApi.Reply r = backend.handle(method, path, body);
                reply(id, r.status, r.body);
                if (r.status == 200 && "/api/blad/proef".equals(path)) Prefs.setStr(ConsoleActivity.this, Zelfcontrole.BLAD, r.body); // voor de zelfcontrole in je cloud
                CloudLogin.applyPending(ConsoleActivity.this, backend); // een in de app gewijzigd wachtwoord ook in Wachtwoorden
            });
        }

        @JavascriptInterface
        public void printRecoverySheet() {
            if (!onOurPage()) return;
            pool.execute(ConsoleActivity.this::print);
        }

        /** Afrekenen bij Mollie binnen de app. */
        @JavascriptInterface
        public void openPay(String url) {
            if (!onOurPage() || url == null || !url.startsWith("https://")) return;
            main.post(() -> startActivityForResult(new Intent(ConsoleActivity.this, PayActivity.class).putExtra(PayActivity.EXTRA_URL, url), REQ_PAY));
        }

        /** Een HTML-document afdrukken of als pdf bewaren (bijv. een factuur). */
        @JavascriptInterface
        public void printHtml(String title, String html) {
            if (!onOurPage() || html == null) return;
            main.post(() -> printDocument(title == null ? "Eigen Cloud" : title, html));
        }

        /**
         * Je cloud openen in de app, ingelogd en op Mail: met het wachtwoord uit de kluis (Wachtwoorden) logt de app
         * zelf in en houdt hij een kopie bij voor later (zie {@link CloudLogin}). Zonder bewaard wachtwoord: inlogscherm.
         */
        @JavascriptInterface
        public void openCloud(String url) {
            if (!onOurPage()) return;
            String u;
            try {
                u = CloudApi.normalize(url);
            } catch (IllegalArgumentException e) {
                openExternal(Uri.parse(url));
                return;
            }
            Clouds.kies(ConsoleActivity.this, Clouds.erbij(ConsoleActivity.this, u));
            android.content.Context hier = Clouds.vast(ConsoleActivity.this);
            pool.execute(() -> {
                CloudLogin.applyPending(ConsoleActivity.this, backend);
                String pw = backend.cloudLogin(u);
                if (pw != null) {
                    CloudLogin.remember(hier, u, "", pw);
                    if (CloudApi.sessionToken(u) == null) CloudLogin.again(hier, u);
                }
                main.post(() -> startActivity(new Intent(ConsoleActivity.this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra(MainActivity.EXTRA_HASH, "#mail")));
            });
        }

        /** Tekst op het klembord (voor "Plakken" bij de Scaleway-sleutels); leeg als er niets is of het niet mag. */
        @JavascriptInterface
        public String clipboard() {
            if (!onOurPage()) return "";
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                ClipData clip = cm == null ? null : cm.getPrimaryClip();
                if (clip == null || clip.getItemCount() == 0) return "";
                CharSequence t = clip.getItemAt(0).coerceToText(ConsoleActivity.this);
                return t == null ? "" : t.toString();
            } catch (RuntimeException e) {
                return ""; // geen focus of geen toestemming (Android 10+): niets
            }
        }

        /** Klaar met wat je vanuit je cloud kwam doen, zoals je herstelblad nakijken: terug daarheen. */
        @JavascriptInterface
        public void sluit() { if (onOurPage()) main.post(ConsoleActivity.this::finish); }

        /** Een rapport over een probleem op het klembord (web-console/probleem.js); er staan geen sleutels in. */
        @JavascriptInterface
        public boolean kopieer(String tekst) { return onOurPage() && Klembord.zet(ConsoleActivity.this, tekst); }

        /** Welke app op welk toestel, voor datzelfde rapport. */
        @JavascriptInterface
        public String toestel() { return onOurPage() ? Klembord.toestel(ConsoleActivity.this) : ""; }

        /** Een wachtwoord naar het klembord, gemarkeerd als gevoelig (Android 13+ toont het dan niet in beeld). */
        @JavascriptInterface
        public void copySecret(String text) {
            if (!onOurPage() || text == null) return;
            main.post(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm == null) return;
                    ClipData clip = ClipData.newPlainText(Taal.t(ConsoleActivity.this, "Wachtwoord"), text);
                    android.os.PersistableBundle extras = new android.os.PersistableBundle();
                    extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
                    clip.getDescription().setExtras(extras);
                    cm.setPrimaryClip(clip);
                } catch (RuntimeException ignored) {
                    // geen klembord
                }
            });
        }

        /** Uitnodiging van een aanbieder (eigencloud://uitnodiging-link): {"dienst":"https://…","code":"…"} of null. */
        @JavascriptInterface
        public String pendingInvite() {
            if (!onOurPage()) return "null";
            String dienst = Prefs.str(ConsoleActivity.this, Prefs.INVITE_DIENST), code = Prefs.str(ConsoleActivity.this, Prefs.INVITE_CODE);
            if (dienst == null || code == null) return "null";
            return Json.stringify(Json.obj("dienst", dienst, "code", code));
        }

        /** De uitnodiging is verwerkt (of afgewezen): vergeten. */
        @JavascriptInterface
        public void clearInvite() {
            if (!onOurPage()) return;
            Prefs.setStr(ConsoleActivity.this, Prefs.INVITE_DIENST, null);
            Prefs.setStr(ConsoleActivity.this, Prefs.INVITE_CODE, null);
        }

        /**
         * Voor aanbieders: het beheer van de eigen Dienst openen (zelfde scherm als vanuit de app, met vingerafdruk), ook
         * meteen op een pagina: {@code https://dienst.x.nl/beheer#/klanten}.
         */
        @JavascriptInterface
        public void openDienst(String url) {
            if (!onOurPage()) return;
            main.post(() -> {
                try {
                    String u = DienstActivity.normalize(url);
                    Prefs.setStr(ConsoleActivity.this, Prefs.DIENST_URL, u);
                    DienstActivity.open(ConsoleActivity.this, url);
                } catch (IllegalArgumentException e) {
                    Uri x = Uri.parse(url);
                    if ("https".equals(x.getScheme())) openExternal(x);
                }
            });
        }

        /** Je eigen Dienst onthouden voor het startscherm van de app ("<naam> beheren"); lege waarden = vergeten. */
        @JavascriptInterface
        public void rememberDienst(String url, String name, String alleen) {
            if (!onOurPage()) return;
            Prefs.setStr(ConsoleActivity.this, Prefs.DIENST_OWN_ONLY, "1".equals(alleen) ? "1" : null);
            String u = url == null ? "" : url.trim(), n = name == null ? "" : name.trim();
            if (u.isEmpty()) {
                Prefs.setStr(ConsoleActivity.this, Prefs.DIENST_OWN_URL, null);
                Prefs.setStr(ConsoleActivity.this, Prefs.DIENST_OWN_NAME, null);
                return;
            }
            try { u = DienstActivity.normalize(u); } catch (IllegalArgumentException e) { return; }
            Prefs.setStr(ConsoleActivity.this, Prefs.DIENST_OWN_URL, u);
            Prefs.setStr(ConsoleActivity.this, Prefs.DIENST_OWN_NAME, n.length() > 60 ? n.substring(0, 60) : n);
        }

        @JavascriptInterface
        public void openUrl(String url) {
            if (!onOurPage()) return;
            Uri u = Uri.parse(url);
            if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) openExternal(u);
        }
    }

    /** Meteen al onze eigen pagina: die kan de brug aanroepen voordat onPageStarted langs is, en dan bleef het scherm op "Laden…" staan. */
    private volatile String currentUrl = Assets.ORIGIN + "/index.html";

    /** De pagina kan alleen van de app komen (andere adressen gaan naar de browser), maar controleer toch. */
    private boolean onOurPage() { return currentUrl.startsWith(Assets.ORIGIN + "/"); }

    private void biometricUnlock(int id) {
        Biometrics.unlock(this, Biometrics.BEHEER, new Biometrics.Done() {
            @Override public void ok(byte[] key) {
                pool.execute(() -> {
                    try {
                        backend.vault.unlockWithKey(key);
                        backend.touch();
                        reply(id, 200, "{\"ok\":true}");
                    } catch (Exception e) {
                        Biometrics.forget(ConsoleActivity.this, Biometrics.BEHEER);
                        updateBiometricState(false);
                        reply(id, 401, Json.stringify(Json.obj("error", "Dat lukte niet; ontgrendel met je " + Biometrics.BEHEER.fallback)));
                    }
                });
            }

            @Override public void fail(String message) {
                updateBiometricState(false);
                reply(id, 401, Json.stringify(Json.obj("error", message)));
            }
        });
    }

    private void biometricEnroll(int id) {
        if (!backend.unlocked() || !Biometrics.available(this)) { reply(id, 400, Json.stringify(Json.obj("error", "Niet beschikbaar"))); return; }
        Biometrics.enroll(this, Biometrics.BEHEER, backend.vault.exportKey(), new Biometrics.Done() {
            @Override public void ok(byte[] unused) { updateBiometricState(false); reply(id, 200, "{\"ok\":true}"); }

            @Override public void fail(String message) { reply(id, 400, Json.stringify(Json.obj("error", message))); }
        });
    }

    /** Herstelblad via Android-afdrukken (daar kun je ook "Opslaan als pdf" kiezen). Wacht op de console, dus niet op de schermdraad. */
    private void print() {
        final String html;
        try { html = Taal.van(this).pagina(backend.recoverySheet()); } catch (SecurityException | java.io.IOException e) { return; }
        main.post(() -> printDocument(Taal.t(this, "Herstelblad Eigen Cloud"), html));
    }

    private void printDocument(String title, String html) {
        WebView pv = new WebView(this);
        printView = pv; // vasthouden tot het afdrukken klaar is
        pv.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return Assets.ours(r.getUrl()) ? Assets.serve(ConsoleActivity.this, r.getUrl()) : null;
            }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }

            @Override public void onPageFinished(WebView v, String url) {
                PrintManager pm = getSystemService(PrintManager.class);
                pm.print(title, v.createPrintDocumentAdapter(title),
                        new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
            }
        });
        pv.loadDataWithBaseURL(Assets.ORIGIN + "/", html, "text/html", "utf-8", null);
    }
}
