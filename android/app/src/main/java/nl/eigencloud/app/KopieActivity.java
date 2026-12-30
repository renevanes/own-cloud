package nl.eigencloud.app;

import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.security.GeneralSecurityException;
import java.security.UnrecoverableKeyException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Consumer;

import javax.crypto.Cipher;

import nl.eigencloud.core.Json;
import nl.eigencloud.core.kopie.KopieRonde;
import nl.eigencloud.core.kopie.Leesslot;

/**
 * De kopie op deze telefoon bekijken ({@link Kopie}): mail, agenda, contacten, taken, notities en bestanden, zonder dat er een cloud bij nodig is. Eerst je
 * vingerafdruk of de pincode van je telefoon, of je herstelsleutel. De database wordt dan leesbaar klaargezet op een plek waar alleen deze app bij kan,
 * en gaat weg zodra dit scherm dichtgaat. Er is niets te wijzigen. De pagina zelf (www/kopie.html) zit in de app.
 */
public final class KopieActivity extends Scherm {
    private static final int REQ_SCHERMSLOT = 1;
    /** Alleen nakijken of de kopie het doet ({@link Zelfcontrole}): het nummer van de cloud. De uitslag gaat terug onder {@link #DEEL}, als json. */
    static final String NAKIJKEN = "nakijken", DEEL = "deel";
    /** Zoveel willekeurige bestanden gaan open bij het nakijken. */
    private static final int PROEF = 30;
    /** Je brak het af. */
    private static final String NIET = "Niet geopend";
    /** Zoveel laten we in het scherm zelf zien; iets groters open je in een andere app. */
    private static final long MAX_BEELD = 40_000_000;

    private final ExecutorService werk = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private volatile String currentUrl = "";
    private volatile KopieDb db;
    private volatile Leesslot.Sleutels sleutels;
    /** De kopie die open is: de map waar hij in staat. */
    private volatile File plek;
    private volatile boolean weg;
    /** Wat er moet gebeuren als je jezelf hebt laten zien. */
    private Consumer<Cipher> daarna;
    private int vraagNr;
    private Context vraagCloud;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (getIntent().hasExtra(NAKIJKEN)) { kijkNa(Clouds.in(this, getIntent().getIntExtra(NAKIJKEN, 0))); return; }
        web = Assets.webView(this);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (Assets.ours(u) && "/kopie/beeld".equals(u.getPath())) return beeld(u);
                // Alles komt uit de app; een ander adres bestaat hier niet, dus een mail kan niets ophalen.
                return Assets.serve(KopieActivity.this, Assets.ours(u) ? u : Uri.parse(Assets.ORIGIN + "/bestaat-niet"));
            }

            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { currentUrl = url == null ? "" : url; }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (Assets.ours(u)) return false;
                // Alleen als je er zelf op tikt; een mail mag je niet ongevraagd ergens heen sturen.
                if (r.hasGesture() && u.getScheme() != null && u.getScheme().matches("https?|mailto|tel")) toon(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "EigenKopie");
        currentUrl = Assets.ORIGIN + "/kopie.html";
        web.loadUrl(currentUrl); // bewust geen restoreState: na een herstart begint hij altijd op slot
    }

    @Override
    @SuppressWarnings("deprecation") // zie Rand
    public void onBackPressed() { if (web == null) super.onBackPressed(); else Assets.terug(web, super::onBackPressed); }

    @Override
    protected void onDestroy() {
        weg = true;
        werk.execute(this::dicht);
        werk.shutdown();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    private void toon(Intent i) {
        try { startActivity(i); } catch (ActivityNotFoundException e) { /* geen app die dit kan openen */ }
    }

    private boolean trusted() {
        Uri u = Uri.parse(currentUrl);
        return Assets.ours(u) && "/kopie.html".equals(u.getPath());
    }

    private void antwoord(int nr, Object wat, String fout) {
        if (web == null) { // nakijken: er is geen pagina
            Map<String, Object> d = wat != null ? Json.asMap(wat) : ZelfRegels.deel("kopie", NIET.equals(fout) ? "doen" : "mis", NIET.equals(fout) ? "vinger" : "fout");
            if (wat == null && !NIET.equals(fout)) d.put("fout", Taal.t(this, fout));
            main.post(() -> { if (!weg) { setResult(RESULT_OK, new Intent().putExtra(DEEL, Json.stringify(d))); finish(); } });
            return;
        }
        String js = "window.dispatchEvent(new CustomEvent('eigenkopie',{detail:" + Json.stringify(Json.obj("nr", nr, "antwoord", wat, "fout", fout == null ? null : Taal.t(this, fout))) + "}))";
        main.post(() -> { if (!weg) web.evaluateJavascript(js, null); });
    }

    private final class Bridge {
        /** Eén vraag van de pagina; het antwoord komt als gebeurtenis "eigenkopie" met hetzelfde nummer. */
        @JavascriptInterface
        public void stuur(int nr, String wat, String json) {
            if (!trusted() || wat == null || json == null || json.length() > 200_000) return;
            Map<String, Object> m = Json.parseObject(json);
            if ("open".equals(wat)) { main.post(() -> open(nr, m)); return; }
            doe(nr, () -> {
                switch (wat) {
                    case "stand": return stand();
                    case "vraag": {
                        KopieDb d = db;
                        if (d == null) throw new IOException("De kopie is dicht");
                        Number max = Json.num(m, "max");
                        return d.vraag(Json.str(m, "sql"), Json.listAt(m, "waarden"), max == null ? 200 : max.intValue());
                    }
                    case "bestand": return bestand(m);
                    case "dicht": dicht(); return true;
                    case "weg": Kopie.bewaardWeg(KopieActivity.this, String.valueOf(Json.str(m, "bewaard"))); return true;
                    default: throw new IOException("Dat kan niet");
                }
            });
        }
    }

    private interface Klus { Object doe() throws IOException, GeneralSecurityException; }

    private void doe(int nr, Klus k) {
        try {
            werk.execute(() -> {
                try { antwoord(nr, k.doe(), null); } catch (IOException | GeneralSecurityException | RuntimeException e) { antwoord(nr, null, reden(e)); }
            });
        } catch (RejectedExecutionException e) { /* het scherm is al dicht */ }
    }

    private static String reden(Exception e) {
        String s = String.valueOf(e.getMessage());
        return s.contains("ENOSPC") || s.contains("No space") ? "Er is te weinig ruimte op je telefoon om de kopie te openen" : e instanceof IOException || e instanceof IllegalArgumentException ? s : "Openen lukte niet: " + e.getClass().getSimpleName();
    }

    /** Welke kopieën er zijn: een per cloud op deze telefoon, en wat er nog apart staat. */
    private Object stand() {
        List<Object> uit = new ArrayList<>();
        for (int nr : Clouds.alle(this)) {
            Context c = Clouds.in(this, nr);
            List<Object> tijden = new ArrayList<>();
            for (String s : KopieRonde.snapshots(Kopie.map(c))) tijden.add(KopieRonde.tijd(s));
            if (!tijden.isEmpty()) uit.add(Json.obj("nr", nr, "naam", Clouds.naam(c), "tijden", tijden, "sleutel", Kopie.heeftSleutel(c) && Appslot.kan(c), "info", Kopie.info(c)));
        }
        for (Object o : Kopie.bewaard(this)) {
            Map<String, Object> b = Json.asMap(o);
            List<Object> tijden = new ArrayList<>();
            for (String s : KopieRonde.snapshots(Kopie.bewaard(this, Json.str(b, "map")))) tijden.add(KopieRonde.tijd(s));
            uit.add(Json.obj("bewaard", b.get("map"), "naam", b.get("naam"), "tijden", tijden, "sleutel", false, "tot", b.get("tot"), "bytes", b.get("bytes")));
        }
        return Json.obj("kopieen", uit);
    }

    // ───────── Openen ─────────

    private void open(int nr, Map<String, Object> m) {
        Number welke = Json.num(m, "cloud"), tijd = Json.num(m, "tijd");
        String getypt = Json.str(m, "sleutel"), apart = Json.str(m, "bewaard");
        if (apart != null) {
            File map = Kopie.bewaard(this, apart);
            if (map == null || tijd == null) antwoord(nr, null, "Deze kopie is er niet meer");
            else doe(nr, () -> openMet(map, Json.str(m, "naam"), tijd.longValue(), Leesslot.uitHerstelsleutel(getypt)));
            return;
        }
        if (welke == null || tijd == null || !Clouds.bestaat(this, welke.intValue())) { antwoord(nr, null, "Deze kopie is er niet meer"); return; }
        Context c = Clouds.in(this, welke.intValue());
        if (getypt != null && !getypt.isEmpty()) {
            doe(nr, () -> openMet(Kopie.map(c), Clouds.naam(c), tijd.longValue(), Leesslot.uitHerstelsleutel(getypt)));
            return;
        }
        laatZien(nr, c, slot -> doe(nr, () -> openMet(Kopie.map(c), Clouds.naam(c), tijd.longValue(), Kopie.sleutels(c, slot))));
    }

    private Object openMet(File van, String cloud, long tijd, Leesslot.Sleutels s) throws IOException {
        dicht();
        String naam = null;
        for (String x : KopieRonde.snapshots(van)) if (KopieRonde.tijd(x) == tijd) naam = x;
        if (naam == null) throw new IOException("Deze kopie is er niet meer");
        File map = Kopie.open(this), f = new File(map, "kopie.sqlite");
        if (!map.isDirectory() && !map.mkdirs()) throw new IOException("Er is te weinig ruimte op je telefoon om de kopie te openen");
        boolean goed = false;
        try {
            try (FileInputStream in = new FileInputStream(new File(KopieRonde.kopieIn(van), naam)); OutputStream uit = new FileOutputStream(f)) { Leesslot.lees(in, s.db, true, uit); }
            // Uit de stand voor meer lezers tegelijk: die heeft twee hulpbestanden nodig die er bij een kopie niet zijn.
            try (RandomAccessFile r = new RandomAccessFile(f, "rw")) { r.seek(18); r.write(new byte[] {1, 1}); }
            db = new KopieDb(f);
            sleutels = s;
            plek = van;
            goed = true;
            return Json.obj("naam", cloud, "tijd", tijd);
        } finally {
            if (!goed) dicht();
        }
    }

    private void dicht() {
        KopieDb d = db;
        db = null;
        sleutels = null;
        plek = null;
        if (d != null) d.close();
        KopieRonde.weg(Kopie.open(this));
    }

    // ───────── Nakijken of hij het doet ─────────

    /** Zonder pagina: eerst jij, dan de nieuwste kopie open, alles nalezen, en weer dicht. */
    private void kijkNa(Context c) {
        android.widget.TextView t = new android.widget.TextView(this);
        t.setText(Taal.t(this, "Je kopie wordt nagekeken…"));
        t.setGravity(android.view.Gravity.CENTER);
        t.setTextSize(18);
        setContentView(t);
        List<String> l = KopieRonde.snapshots(Kopie.map(c));
        if (l.isEmpty()) { antwoord(0, ZelfRegels.deel("kopie", "later", "bezig"), null); return; }
        if (!Kopie.heeftSleutel(c)) { antwoord(0, ZelfRegels.deel("kopie", "mis", "sleutel"), null); return; }
        laatZien(0, c, slot -> doe(0, () -> {
            try { return uitslag(c, KopieRonde.tijd(l.get(0)), slot); } catch (Leesslot.Dicht e) { return ZelfRegels.deel("kopie", "mis", "database"); } finally { dicht(); }
        }));
    }

    private Object uitslag(Context c, long tijd, Cipher slot) throws IOException, GeneralSecurityException {
        openMet(Kopie.map(c), Clouds.naam(c), tijd, Kopie.sleutels(c, slot));
        KopieDb d = db;
        if (d == null) throw new IOException("De kopie is dicht");
        try {
            if (!"ok".equals(Json.jsString(Json.asMap(d.vraag("pragma quick_check(1)", new ArrayList<>(), 1).get(0)).get("quick_check")))) return ZelfRegels.deel("kopie", "mis", "database");
        } catch (android.database.SQLException e) { return ZelfRegels.deel("kopie", "mis", "database"); }
        // Alleen wat van jezelf is, net als het scherm van de kopie (www/kopie-vragen.js).
        Map<String, Object> n = Json.asMap(d.vraag("SELECT (SELECT COUNT(*) FROM messages WHERE user_id = 1) AS mails, (SELECT COUNT(*) FROM events WHERE user_id = 1) AS afspraken,"
                + " (SELECT COUNT(*) FROM contacts WHERE user_id = 1) AS contacten", new ArrayList<>(), 1).get(0));
        List<File> proef = new ArrayList<>();
        long er = trek(new File(KopieRonde.kopieIn(Kopie.map(c)), "blobs"), proef, 0, new java.util.Random());
        int stuk = 0;
        OutputStream nergens = new OutputStream() {
            @Override public void write(int b) { /* alleen lezen of het klopt */ }

            @Override public void write(byte[] b, int off, int len) { /* idem */ }
        };
        for (File f : proef) try { lees(f, nergens); } catch (Leesslot.Dicht e) { stuk++; }
        return ZelfRegels.deel("kopie", stuk > 0 ? "mis" : "goed", stuk > 0 ? "stuk" : "ok", "van", tijd, "mails", n.get("mails"), "afspraken", n.get("afspraken"), "contacten", n.get("contacten"),
                "bestanden", er, "proef", proef.size(), "stuk", stuk);
    }

    /** Een eerlijke greep uit alle bestanden in een map: elk heeft evenveel kans. Geeft terug hoeveel het er zijn. */
    private static long trek(File map, List<File> uit, long al, java.util.Random kans) {
        File[] l = map.listFiles();
        if (l != null) for (File f : l) {
            if (f.isDirectory()) { al = trek(f, uit, al, kans); continue; }
            al++;
            if (f.length() > MAX_BEELD) continue; // een lange video nalezen duurt te lang
            if (uit.size() < PROEF) uit.add(f);
            else { long k = (long) (kans.nextDouble() * al); if (k < PROEF) uit.set((int) k, f); }
        }
        return al;
    }

    // ───────── Bestanden ─────────

    private File blob(String pad) throws IOException {
        File van = plek;
        String naam = "blobs/" + pad;
        if (van == null) throw new IOException("De kopie is dicht");
        if (pad == null || !KopieRonde.goed(naam)) throw new IOException("Dit bestand staat niet in je kopie");
        File f = new File(KopieRonde.kopieIn(van), naam);
        if (!f.isFile()) throw new IOException("Dit bestand staat niet in je kopie");
        return f;
    }

    private void lees(File f, OutputStream uit) throws IOException {
        Leesslot.Sleutels s = sleutels;
        if (s == null) throw new IOException("De kopie is dicht");
        try (FileInputStream in = new FileInputStream(f)) { Leesslot.lees(in, s.bestanden, false, uit); }
    }

    /** Een bijlage of bestand openen in een andere app. */
    private Object bestand(Map<String, Object> m) throws IOException {
        File f = blob(Json.str(m, "pad"));
        String naam = Json.str(m, "naam"), mime = Json.str(m, "mime");
        Uri u = GmailFiles.share(this, naam == null || naam.isEmpty() ? "bestand" : naam, uit -> lees(f, uit));
        Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime != null && mime.contains("/") ? mime : GmailFiles.mimeFor(u.getLastPathSegment())).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        main.post(() -> toon(Intent.createChooser(i, null).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)));
        return true;
    }

    /** Een foto in het scherm zelf. */
    private WebResourceResponse beeld(Uri u) {
        try {
            File f = blob(u.getQueryParameter("pad"));
            if (f.length() > MAX_BEELD) throw new IOException("Te groot");
            ByteArrayOutputStream uit = new ByteArrayOutputStream((int) f.length());
            lees(f, uit);
            return new WebResourceResponse("image/*", null, new ByteArrayInputStream(uit.toByteArray()));
        } catch (IOException | RuntimeException e) {
            return Assets.serve(this, Uri.parse(Assets.ORIGIN + "/bestaat-niet"));
        }
    }

    // ───────── Laat zien dat jij het bent ─────────

    /**
     * Vraagt om je vingerafdruk, gezicht of pincode en geeft daarna het slot op de leessleutels ({@link KopieSlot}). Dat slot zit in de beveiligde hardware
     * van de telefoon en gaat alleen open als Android die vraag zelf goedkeurde: deze app kan er niet omheen.
     */
    private void laatZien(int nr, Context c, Consumer<Cipher> ok) {
        if (!Appslot.kan(this)) { antwoord(nr, null, "Zet eerst een schermvergrendeling op je telefoon, of gebruik je herstelsleutel."); return; }
        daarna = ok;
        vraagNr = nr;
        vraagCloud = c;
        if (Build.VERSION.SDK_INT < 30) { schermslot(); return; }
        try {
            new BiometricPrompt.Builder(this).setTitle(Taal.t(this, "Kopie openen")).setConfirmationRequired(false)
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL).build()
                    .authenticate(new BiometricPrompt.CryptoObject(Kopie.slot(c)), new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                        @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) { klaar(r.getCryptoObject().getCipher(), NIET); }

                        @Override public void onAuthenticationError(int code, CharSequence melding) { klaar(null, NIET); }
                    });
        } catch (GeneralSecurityException | IOException | RuntimeException e) { klaar(null, slotFout(e)); }
    }

    /** Voor Android 11: het schermslot zelf, en daarna werkt het slot nog een halve minuut. */
    @SuppressWarnings("deprecation") // de opvolger is BiometricPrompt, en die kan dit hier nog niet
    private void schermslot() {
        Intent i = getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent(Taal.t(this, "Kopie openen"), null);
        try {
            if (i == null) klaar(null, NIET); else startActivityForResult(i, REQ_SCHERMSLOT);
        } catch (RuntimeException e) { klaar(null, slotFout(e)); }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req != REQ_SCHERMSLOT) { super.onActivityResult(req, result, data); return; }
        try {
            klaar(result == RESULT_OK ? Kopie.slot(vraagCloud) : null, NIET);
        } catch (GeneralSecurityException | IOException | RuntimeException e) { klaar(null, slotFout(e)); }
    }

    private String slotFout(Exception e) {
        // Was de schermvergrendeling even weg, dan heeft Android het slot voorgoed ongeldig gemaakt.
        if (e instanceof KeyPermanentlyInvalidatedException || e instanceof UnrecoverableKeyException) {
            Kopie.zonderSleutel(vraagCloud);
            return "De sleutel staat niet meer op deze telefoon. Gebruik je herstelsleutel.";
        }
        return "Openen lukte niet: " + e.getClass().getSimpleName();
    }

    private void klaar(Cipher slot, String fout) {
        Consumer<Cipher> r = daarna;
        daarna = null;
        if (r == null) return;
        if (slot != null) r.accept(slot); else antwoord(vraagNr, null, fout);
    }
}
