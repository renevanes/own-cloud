package nl.eigencloud.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;

/**
 * De kluis (web/kluis) op de telefoon. De pagina en al het versleutelen komen uit de app zelf, niet van de server: ook een
 * server die is overgenomen kan dus geen andere pagina sturen die je wachtwoord doorgeeft. Deze klasse doet het verkeer met
 * de cloud (alleen /api/kluis, en alles is dan al versleuteld, behalve wat je zelf terugzet naar Bestanden), de vingerafdruk
 * en het bewaren van een bestand op de telefoon.
 */
public final class KluisActivity extends Scherm {
    private static final int REQ_FILES = 1, REQ_SAVE = 2, REQ_CAMERA = 3;
    private static final String EXTRA_DEEL = "deel";
    private static final String PAGE = Assets.ORIGIN + "/kluis/";

    private WebView web;
    private final Toestemming toestemming = new Toestemming(this, Assets::ours);
    private final Handler main = new Handler(Looper.getMainLooper());
    /** Eén tegelijk: de delen van een bestand komen zo in de goede volgorde op de telefoon. */
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private volatile String currentUrl = "";
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraFoto;
    private int saveId;
    private OutputStream saving; // alleen op de draad van files

    /** deel = waar de kluis opent zodra hij van het slot is, bijvoorbeeld "stamgegevens", "bestand/12" of "zoek/loonstrook"; null = de lijst. */
    static Intent intent(Context c, String deel) { return new Intent(c, KluisActivity.class).putExtra(EXTRA_DEEL, deel); }

    static void open(Context c, String deel) { c.startActivity(intent(c, deel)); }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        // Geen schermafbeeldingen, en geen voorbeeld in "recente apps".
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        web = Assets.webView(this);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                // Alles komt uit de app; een ander adres bestaat hier niet.
                return Assets.serve(KluisActivity.this, Assets.ours(r.getUrl()) ? r.getUrl() : Uri.parse(Assets.ORIGIN + "/bestaat-niet"));
            }

            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { currentUrl = url == null ? "" : url; }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(PAGE); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            // Slaappraat luistert mee zolang je dat scherm open hebt.
            @Override public void onPermissionRequest(PermissionRequest r) { main.post(() -> toestemming.vraag(r)); }
            @Override public void onPermissionRequestCanceled(PermissionRequest r) { main.post(() -> toestemming.ingetrokken(r)); }

            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                if (params.isCaptureEnabled() && camera()) return true; // zonder camera-app: gewoon een foto kiezen
                try {
                    startActivityForResult(params.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), REQ_FILES);
                } catch (RuntimeException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "EigenKluis");
        // Bewust geen restoreState: na een herstart van de app begint de kluis altijd op slot.
        String deel = getIntent().getStringExtra(EXTRA_DEEL);
        web.loadUrl(PAGE + "index.html" + (deel != null && deel.matches("[a-z][a-z-]{1,24}(/[0-9]{1,15})?|zoek/[A-Za-z0-9%._~!*'()-]{1,900}") ? "#" + deel : ""));
    }

    /** Een document fotograferen. De foto komt alleen in deze app terecht, niet in de galerij. */
    private boolean camera() {
        try {
            Uri foto = ScanFoto.nieuw(this);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, foto);
            i.setClipData(ClipData.newRawUri("", foto)); // zo geldt de toestemming hieronder ook voor EXTRA_OUTPUT
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(i, REQ_CAMERA);
            cameraFoto = foto;
            return true;
        } catch (RuntimeException | IOException e) {
            return false;
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.__kluisTerug ? String(window.__kluisTerug()) : 'false'", v -> {
            if (!"\"true\"".equals(v)) super.onBackPressed();
        });
    }

    @Override
    protected void onDestroy() {
        files.execute(this::stopSaving);
        files.shutdown();
        pool.shutdown();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        toestemming.antwoord(req);
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req == REQ_CAMERA) {
            if (fileCallback != null) fileCallback.onReceiveValue(result == RESULT_OK && cameraFoto != null ? new Uri[] { cameraFoto } : null);
            fileCallback = null;
            cameraFoto = null;
        } else if (req == REQ_FILES && fileCallback != null) {
            List<Uri> uris = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
                else if (data.getData() != null) uris.add(data.getData());
            }
            fileCallback.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
            fileCallback = null;
        } else if (req == REQ_SAVE) {
            int id = saveId;
            Uri to = result == RESULT_OK && data != null ? data.getData() : null;
            if (to == null) { reply(id, 204, ""); return; }
            files.execute(() -> {
                stopSaving();
                try {
                    saving = getContentResolver().openOutputStream(to, "w");
                    reply(id, saving != null ? 200 : 500, "");
                } catch (IOException | RuntimeException e) {
                    reply(id, 500, "");
                }
            });
        } else super.onActivityResult(req, result, data);
    }

    private void stopSaving() {
        try { if (saving != null) saving.close(); } catch (IOException ignored) { /* niet afgemaakt */ }
        saving = null;
    }

    private void reply(int id, int status, String type, byte[] data) {
        String js = "window.__kluisAntwoord(" + id + "," + status + "," + Json.quote(type) + ",'" + (data == null ? "" : Bytes.base64(data)) + "')";
        main.post(() -> { if (!isDestroyed()) web.evaluateJavascript(js, null); });
    }

    private void reply(int id, int status, String text) { reply(id, status, "text/plain", Bytes.utf8(text)); }

    private boolean onOurPage() { return currentUrl.startsWith(PAGE); }

    private static byte[] bytes(String base64url) { return Bytes.fromBase64(base64url.replace('-', '+').replace('_', '/')); }

    /** Wat web/kluis/brug.js kan aanroepen. Antwoorden komen terug via __kluisAntwoord. */
    final class Bridge {
        @JavascriptInterface
        public void stuur(int id, String method, String path, String type, String body) {
            if (!onOurPage()) return;
            pool.execute(() -> {
                try {
                    if (!method.matches("GET|POST|PUT|DELETE") || !path.matches("/api/kluis(/[a-z0-9/-]*)?(\\?na=[a-f0-9-]+)?")) { reply(id, 400, ""); return; }
                    CloudApi api = CloudApi.fromApp(KluisActivity.this);
                    if (api == null) { reply(id, 401, ""); return; }
                    Map<String, String> h = Http.headers("authorization", "Bearer " + api.token());
                    if (!type.isEmpty()) h.put("content-type", type);
                    Http.Response r = Http.request(method, api.base + path, h, type.isEmpty() ? null : bytes(body), 60_000);
                    String ct = r.headers.get("content-type");
                    reply(id, r.status, ct == null ? "" : ct, r.body);
                } catch (IOException | RuntimeException e) {
                    reply(id, 0, "");
                }
            });
        }

        /** {"kan":…, "aan":…}: is er een vingerafdruk, en hoort de bewaarde sleutel bij deze kluis? */
        @JavascriptInterface
        public String vinger(String kluis) {
            KluisActivity a = KluisActivity.this;
            boolean on = onOurPage() && Biometrics.enrolled(a, Biometrics.KLUIS) && kluis.equals(Prefs.str(a, Prefs.KLUIS_ID));
            return Json.stringify(Json.obj("kan", Biometrics.available(a), "aan", on && Biometrics.available(a)));
        }

        @JavascriptInterface
        public void vingerAan(int id, String kluis, String key) {
            if (!onOurPage()) return;
            Prefs.setStr(KluisActivity.this, Prefs.KLUIS_ID, kluis);
            main.post(() -> Biometrics.enroll(KluisActivity.this, Biometrics.KLUIS, bytes(key), done(id)));
        }

        @JavascriptInterface
        public void vingerOpen(int id) {
            if (onOurPage()) main.post(() -> Biometrics.unlock(KluisActivity.this, Biometrics.KLUIS, done(id)));
        }

        @JavascriptInterface
        public void vingerUit() { if (onOurPage()) Biometrics.forget(KluisActivity.this, Biometrics.KLUIS); }

        private Biometrics.Done done(int id) {
            return new Biometrics.Done() {
                @Override public void ok(byte[] value) { reply(id, 200, "", value); }

                @Override public void fail(String message) { reply(id, 400, Taal.t(KluisActivity.this, message)); }
            };
        }

        /** Een geopend bestand op de telefoon bewaren: Android vraagt waar, daarna komt de inhoud in delen. */
        @JavascriptInterface
        public void bewaarBegin(int id, String name, String mime) {
            if (!onOurPage()) return;
            main.post(() -> {
                saveId = id;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime.split(";")[0]).putExtra(Intent.EXTRA_TITLE, name);
                try { startActivityForResult(i, REQ_SAVE); } catch (RuntimeException e) { reply(id, 500, ""); }
            });
        }

        @JavascriptInterface
        public void bewaarDeel(int id, String data) {
            if (!onOurPage()) return;
            files.execute(() -> {
                try {
                    if (saving == null) throw new IOException("Niets geopend");
                    saving.write(bytes(data));
                    reply(id, 200, "");
                } catch (IOException | RuntimeException e) {
                    stopSaving();
                    reply(id, 500, "");
                }
            });
        }

        @JavascriptInterface
        public void bewaarKlaar(int id) {
            if (!onOurPage()) return;
            files.execute(() -> {
                try {
                    if (saving == null) throw new IOException("Niets geopend");
                    saving.close();
                    reply(id, 200, "");
                } catch (IOException e) {
                    reply(id, 500, "");
                } finally {
                    saving = null;
                }
            });
        }

        /** Naar het klembord, gemarkeerd als gevoelig (Android 13+ toont het dan niet in beeld). */
        @JavascriptInterface
        public void kopieer(String text) {
            if (!onOurPage()) return;
            main.post(() -> {
                ClipData clip = ClipData.newPlainText("Kluis", text);
                android.os.PersistableBundle extras = new android.os.PersistableBundle();
                extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
                clip.getDescription().setExtras(extras);
                ClipboardManager cm = getSystemService(ClipboardManager.class);
                if (cm != null) cm.setPrimaryClip(clip);
            });
        }

        /** Wanneer een document bijna verloopt: alleen tijdstippen, geen gegevens. */
        @JavascriptInterface
        public void wekkers(String tijden) { if (onOurPage()) KluisWekker.zet(KluisActivity.this, tijden); }

        @JavascriptInterface
        public void sluit() { if (onOurPage()) main.post(KluisActivity.this::finish); }
    }
}
