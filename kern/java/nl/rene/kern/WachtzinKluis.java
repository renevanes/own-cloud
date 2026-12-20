package nl.rene.kern;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.text.Normalizer;
import java.util.Arrays;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

import org.json.JSONObject;

/**
 * Een kluisbestand met een wachtwoordzin, in een vast formaat (zodat een app met een bestaande kluis in dit formaat
 * zonder omzetten kan overstappen): PBKDF2-HMAC-SHA256 over de NFKC-genormaliseerde wachtwoordzin (16 bytes zout,
 * standaard {@link #ROUNDS} rondes) → AES-256-GCM met extra gegevens die de app kiest. Bestand:
 * {@code {"v":1,"kdf":"pbkdf2","iter":…,"salt":base64,"data":base64}}, data = [0x01][nonce 12][versleuteld + tag 16].
 *
 * De inhoud is tekst (meestal JSON) die de app zelf kiest. Ontsleuteld staat hij alleen in het geheugen; {@link #opSlot()}
 * wist de sleutel. Voor ontgrendelen met de vingerafdruk kan de app de afgeleide sleutel ({@link #sleutel()}) met een
 * sleutel uit de Android Keystore inpakken en later {@link #openMetSleutel} gebruiken. Niet veilig voor meer draden
 * tegelijk: de app roept hem vanaf één draad aan (of zet er zelf een slot omheen).
 */
public final class WachtzinKluis {
    public static final int ROUNDS = 310_000, MIN_ROUNDS = 100_000, MAX_ROUNDS = 5_000_000, MIN_LENGTE = 12;
    public static final int MAX_BESTAND = 4 * 1024 * 1024;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final File bestand;
    private final String aad;
    private byte[] sleutel, zout;
    private int rondes = ROUNDS;
    private String inhoud;
    private JSONObject extra = new JSONObject();

    /** @param aad extra gegevens bij het versleutelen (bijv. "vault"). */
    public WachtzinKluis(File bestand, String aad) { this.bestand = bestand; this.aad = aad == null ? "" : aad; }

    public boolean bestaat() { return bestand.isFile(); }
    public boolean open() { return inhoud != null; }
    /** De ontsleutelde inhoud; null als hij op slot is. */
    public String inhoud() { return inhoud; }
    public void zetInhoud(String s) { vereisOpen(); inhoud = s == null ? "" : s; }

    // ---------- zuiver ----------

    /** PBKDF2-HMAC-SHA256 over de NFKC-genormaliseerde wachtwoordzin, 32 bytes. */
    public static byte[] afleiden(String wachtzin, byte[] zout, int rondes) {
        char[] pw = Normalizer.normalize(wachtzin == null ? "" : wachtzin, Normalizer.Form.NFKC).toCharArray();
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(pw, zout, rondes, 256)).getEncoded();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("PBKDF2 niet beschikbaar", e);
        } finally { Arrays.fill(pw, '\0'); }
    }

    public static byte[] verzegel(byte[] sleutel, byte[] data, String aad) {
        byte[] nonce = new byte[12];
        RANDOM.nextBytes(nonce);
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(sleutel, "AES"), new GCMParameterSpec(128, nonce));
            if (aad != null && !aad.isEmpty()) c.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
            byte[] ct = c.doFinal(data);
            byte[] out = new byte[1 + 12 + ct.length];
            out[0] = 1;
            System.arraycopy(nonce, 0, out, 1, 12);
            System.arraycopy(ct, 0, out, 13, ct.length);
            return out;
        } catch (GeneralSecurityException e) { throw new IllegalStateException("Versleutelen mislukt", e); }
    }

    /** Ontsleutelen; SecurityException bij een verkeerde sleutel of een veranderd bestand. */
    public static byte[] ontzegel(byte[] sleutel, byte[] buf, String aad) {
        if (buf == null || buf.length < 29 || buf[0] != 1) throw new SecurityException("Ongeldig versleuteld bericht");
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(sleutel, "AES"), new GCMParameterSpec(128, buf, 1, 12));
            if (aad != null && !aad.isEmpty()) c.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
            return c.doFinal(buf, 13, buf.length - 13);
        } catch (AEADBadTagException e) { throw new SecurityException("Sleutel past niet");
        } catch (GeneralSecurityException e) { throw new SecurityException("Ontsleutelen mislukt"); }
    }

    // ---------- de kluis ----------

    /** Een nieuwe kluis (wachtzin minstens {@link #MIN_LENGTE} tekens); overschrijft een bestaande. */
    public void maak(String wachtzin, String inhoud) throws IOException {
        if (wachtzin == null || wachtzin.length() < MIN_LENGTE) throw new IllegalArgumentException("Kies een wachtwoordzin van minstens " + MIN_LENGTE + " tekens");
        zout = new byte[16]; RANDOM.nextBytes(zout);
        rondes = ROUNDS;
        sleutel = afleiden(wachtzin, zout, rondes);
        this.inhoud = inhoud == null ? "" : inhoud;
        extra = new JSONObject();
        bewaar();
    }

    private JSONObject lees() throws IOException {
        if (!bestand.isFile() || bestand.length() > MAX_BESTAND) throw new IOException("Geen kluis");
        try (InputStream in = new FileInputStream(bestand)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            JSONObject f = new JSONObject(new String(b.toByteArray(), StandardCharsets.UTF_8));
            int it = f.optInt("iter", 0);
            if (f.optInt("v") != 1 || !"pbkdf2".equals(f.optString("kdf")) || it < MIN_ROUNDS || it > MAX_ROUNDS) throw new IOException("Onbekend kluisformaat");
            return f;
        } catch (org.json.JSONException | IllegalArgumentException e) { throw new IOException("Kluisbestand is beschadigd"); }
    }

    /** Openen met de wachtwoordzin; SecurityException als hij niet klopt. */
    public void openMet(String wachtzin) throws IOException {
        JSONObject f = lees();
        byte[] z = zoutVan(f);
        int it = f.optInt("iter");
        ontgrendel(f, afleiden(wachtzin, z, it), z, it);
    }

    /** Openen met een eerder bewaarde afgeleide sleutel (bijv. na de vingerafdruk uit de Keystore gehaald). */
    public void openMetSleutel(byte[] afgeleid) throws IOException {
        if (afgeleid == null || afgeleid.length != 32) throw new SecurityException("Sleutel past niet");
        JSONObject f = lees();
        ontgrendel(f, afgeleid.clone(), zoutVan(f), f.optInt("iter"));
    }

    private void ontgrendel(JSONObject f, byte[] k, byte[] z, int it) throws IOException {
        byte[] buf;
        try { buf = Basis64.uit(f.optString("data")); } catch (IllegalArgumentException e) { throw new IOException("Kluisbestand is beschadigd"); }
        byte[] data;
        try { data = ontzegel(k, buf, aad); }
        catch (RuntimeException e) { Arrays.fill(k, (byte) 0); throw e; }
        sleutel = k; zout = z; rondes = it;
        inhoud = new String(data, StandardCharsets.UTF_8);
        Arrays.fill(data, (byte) 0);
        JSONObject x = new JSONObject();
        try {
            java.util.Iterator<String> ks = f.keys();
            while (ks.hasNext()) { String n = ks.next(); if (!java.util.Arrays.asList("v", "kdf", "iter", "salt", "data").contains(n)) x.put(n, f.opt(n)); }
        } catch (org.json.JSONException e) { throw new IOException("Kluisbestand is beschadigd"); }
        extra = x;
    }

    private static byte[] zoutVan(JSONObject f) throws IOException {
        try { byte[] z = Basis64.uit(f.optString("salt")); if (z.length < 16) throw new IOException("Kluisbestand is beschadigd"); return z; }
        catch (IllegalArgumentException e) { throw new IOException("Kluisbestand is beschadigd"); }
    }

    /** Een kopie van de afgeleide sleutel (32 bytes), om in te pakken met de Keystore. */
    public byte[] sleutel() { vereisOpen(); return sleutel.clone(); }

    /** Sleutel en inhoud vergeten. */
    public void opSlot() { if (sleutel != null) Arrays.fill(sleutel, (byte) 0); sleutel = null; inhoud = null; }

    /** Kluis weg (bestand en tijdelijk bestand). */
    public void weg() { opSlot(); bestand.delete(); new File(bestand.getPath() + ".tmp").delete(); }

    private void vereisOpen() { if (sleutel == null || zout == null || inhoud == null) throw new IllegalStateException("Kluis is op slot"); }

    /** Versleuteld en in één keer wegschrijven (tijdelijk bestand, dan hernoemen), alleen leesbaar voor de app. Velden die de kern niet kent blijven. */
    public void bewaar() throws IOException {
        vereisOpen();
        try {
            JSONObject f = new JSONObject(extra.toString()).put("v", 1).put("kdf", "pbkdf2").put("iter", rondes)
                    .put("salt", Basis64.in(zout)).put("data", Basis64.in(verzegel(sleutel, inhoud.getBytes(StandardCharsets.UTF_8), aad)));
            File dir = bestand.getAbsoluteFile().getParentFile();
            if (dir != null) dir.mkdirs();
            File tmp = new File(bestand.getPath() + ".tmp");
            try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(f.toString().getBytes(StandardCharsets.UTF_8)); o.getFD().sync(); }
            tmp.setReadable(false, false); tmp.setReadable(true, true); tmp.setWritable(false, false); tmp.setWritable(true, true);
            if (!tmp.renameTo(bestand) && (!bestand.delete() || !tmp.renameTo(bestand))) throw new IOException("Kluis opslaan mislukt");
        } catch (org.json.JSONException e) { throw new IOException("Kluis opslaan mislukt"); }
    }

    /** Gewone base64 met = (zoals java.util.Base64, dat pas vanaf Android 8 bestaat). */
    static final class Basis64 {
        private Basis64() { }
        private static final char[] A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
        static String in(byte[] b) {
            StringBuilder s = new StringBuilder((b.length + 2) / 3 * 4);
            for (int i = 0; i < b.length; i += 3) {
                int n = (b[i] & 0xff) << 16 | (i + 1 < b.length ? (b[i + 1] & 0xff) << 8 : 0) | (i + 2 < b.length ? b[i + 2] & 0xff : 0);
                s.append(A[n >> 18 & 63]).append(A[n >> 12 & 63]).append(i + 1 < b.length ? A[n >> 6 & 63] : '=').append(i + 2 < b.length ? A[n & 63] : '=');
            }
            return s.toString();
        }
        static byte[] uit(String s) {
            String t = s == null ? "" : s.replaceAll("\\s", "");
            if (t.length() % 4 != 0) throw new IllegalArgumentException("base64");
            int pad = t.endsWith("==") ? 2 : t.endsWith("=") ? 1 : 0;
            byte[] out = new byte[t.length() / 4 * 3 - pad];
            int o = 0;
            for (int i = 0; i < t.length(); i += 4) {
                int n = 0;
                for (int j = 0; j < 4; j++) {
                    char c = t.charAt(i + j);
                    int v = c == '=' && i + j >= t.length() - pad ? 0 : waarde(c);
                    n = n << 6 | v;
                }
                for (int j = 0; j < 3 && o < out.length; j++) out[o++] = (byte) (n >> (16 - 8 * j));
            }
            return out;
        }
        private static int waarde(char c) {
            if (c >= 'A' && c <= 'Z') return c - 'A';
            if (c >= 'a' && c <= 'z') return c - 'a' + 26;
            if (c >= '0' && c <= '9') return c - '0' + 52;
            if (c == '+') return 62;
            if (c == '/') return 63;
            throw new IllegalArgumentException("base64");
        }
    }
}
