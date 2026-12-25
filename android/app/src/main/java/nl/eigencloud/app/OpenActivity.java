package nl.eigencloud.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.widget.Toast;

import nl.eigencloud.core.Json;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * "Openen met Eigen Cloud": een pdf, document, e-mail of zip uit een andere app bekijken met de lezer van Bestanden. Het bestand gaat
 * nergens heen: het staat even in de tijdelijke map van deze app tot het scherm het heeft gelezen (web/features/telefoonbestand.js),
 * en komt pas in je cloud als je het daar bewaart.
 */
public final class OpenActivity extends Activity {
    /** Zoveel toont het scherm ook hooguit (web/features/bestanden.js). */
    private static final long MAX = 40_000_000;
    private static final int STUK = 768 * 1024;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Uri u = getIntent().getData();
        // Alleen wat een andere app echt aanbiedt; nooit een pad of iets uit deze app zelf.
        if (b != null || u == null || !"content".equals(u.getScheme()) || String.valueOf(u.getAuthority()).startsWith(getPackageName())) { finish(); return; }
        new Thread(() -> {
            String fout = lees(u);
            runOnUiThread(() -> {
                if (fout != null) Toast.makeText(this, Taal.t(this, fout), Toast.LENGTH_LONG).show();
                else startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                finish();
            });
        }, "eigen-openen").start();
    }

    private String lees(Uri u) {
        klaar(this);
        try (InputStream in = getContentResolver().openInputStream(u)) {
            if (in == null) throw new IOException("leeg");
            Files.createDirectories(map(this).toPath());
            long n = 0;
            try (OutputStream uit = new FileOutputStream(new File(map(this), "bestand"))) {
                byte[] buf = new byte[64 * 1024];
                for (int k; (k = in.read(buf)) > 0; ) {
                    if ((n += k) > MAX) { klaar(this); return "Dit bestand is te groot om hier te openen."; }
                    uit.write(buf, 0, k);
                }
            }
            // De naam komt het laatst: pas dan is het bestand compleet.
            Files.write(new File(map(this), "naam").toPath(), ShareActivity.displayName(this, u).getBytes(StandardCharsets.UTF_8));
            return null;
        } catch (IOException | RuntimeException e) { // ook een SecurityException: de andere app gaf het niet echt vrij
            klaar(this);
            return "Deze app geeft het bestand niet door. Bewaar het eerst op je telefoon.";
        }
    }

    private static File map(Context c) { return new File(c.getCacheDir(), "geopend"); }

    /** Wat er klaarstaat, als JSON; leeg als er niets is. */
    static String wat(Context c) {
        File f = new File(map(c), "bestand"), naam = new File(map(c), "naam");
        if (!naam.isFile()) return "";
        // Niet opgehaald (bijvoorbeeld omdat je nog moest inloggen): een uur later is het niet meer wat je zocht.
        if (System.currentTimeMillis() - naam.lastModified() > 3_600_000) { klaar(c); return ""; }
        try { return Json.stringify(Json.obj("naam", new String(Files.readAllBytes(naam.toPath()), StandardCharsets.UTF_8), "grootte", f.length())); } catch (IOException e) { return ""; }
    }

    /** Een stuk van het bestand vanaf `van`, in base64; leeg aan het eind. */
    static String stuk(Context c, long van) {
        try (RandomAccessFile f = new RandomAccessFile(new File(map(c), "bestand"), "r")) {
            if (van < 0 || van >= f.length()) return "";
            byte[] b = new byte[(int) Math.min(STUK, f.length() - van)];
            f.seek(van);
            f.readFully(b);
            return Base64.encodeToString(b, Base64.NO_WRAP);
        } catch (IOException e) {
            return "";
        }
    }

    static void klaar(Context c) {
        for (String n : new String[]{"naam", "bestand"}) {
            File f = new File(map(c), n);
            if (f.exists() && !f.delete()) f.deleteOnExit();
        }
    }
}
