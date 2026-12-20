package nl.rene.kern;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Base64;

/** Kluis met wachtwoordzin (kern): openen, verkeerde zin, veranderd bestand, vast formaat, base64. */
public class WachtzinKluisTest {
    static int fails = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fails++; }
    interface Doe { void run() throws Exception; }
    static boolean gooit(Doe d, Class<?> soort) { try { d.run(); return false; } catch (Throwable t) { return soort.isInstance(t); } }

    public static void main(String[] args) throws Exception {
        // base64 gelijk aan die van Java, ook alle lengtes
        java.util.Random r = new java.util.Random(7);
        boolean b64 = true;
        for (int n = 0; n < 70; n++) {
            byte[] b = new byte[n]; r.nextBytes(b);
            String s = WachtzinKluis.Basis64.in(b);
            if (!s.equals(Base64.getEncoder().encodeToString(b)) || !java.util.Arrays.equals(WachtzinKluis.Basis64.uit(s), b)) b64 = false;
        }
        check(b64, "base64 gelijk aan java.util.Base64");
        check(gooit(() -> WachtzinKluis.Basis64.uit("ab$="), IllegalArgumentException.class) && gooit(() -> WachtzinKluis.Basis64.uit("abc"), IllegalArgumentException.class), "base64: onzin geweigerd");

        File dir = new File("build/wachtzinkluis-test"); dir.mkdirs();
        File f = new File(dir, "kluis.json"); f.delete();
        WachtzinKluis k = new WachtzinKluis(f, "vault");
        check(gooit(() -> k.maak("kort", "{}"), IllegalArgumentException.class), "wachtzin korter dan 12 tekens geweigerd");
        k.maak("correct paard batterij", "{\"geheim\":\"abc\"}");
        String bestand = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
        check(!bestand.contains("geheim") && !bestand.contains("abc"), "inhoud staat niet leesbaar in het bestand");
        byte[] sl = k.sleutel();
        k.opSlot();
        check(!k.open() && k.inhoud() == null && gooit(k::sleutel, IllegalStateException.class), "op slot: niets meer in het geheugen");
        WachtzinKluis k2 = new WachtzinKluis(f, "vault");
        check(gooit(() -> k2.openMet("verkeerde zin!!"), SecurityException.class) && !k2.open(), "verkeerde wachtzin: dicht");
        k2.openMet("correct paard batterij");
        check("{\"geheim\":\"abc\"}".equals(k2.inhoud()), "goede wachtzin: inhoud terug");
        // NFKC: dezelfde zin met een ander geschreven teken
        WachtzinKluis k3 = new WachtzinKluis(f, "vault");
        k3.openMetSleutel(sl);
        check(k3.open(), "openen met de bewaarde sleutel (vingerafdruk)");
        check(gooit(() -> new WachtzinKluis(f, "vault").openMetSleutel(new byte[32]), SecurityException.class), "andere sleutel: dicht");
        check(gooit(() -> new WachtzinKluis(f, "iets anders").openMet("correct paard batterij"), SecurityException.class), "andere extra gegevens: dicht");
        // Aanpassen en bewaren; onbekende velden blijven (zoals "lock")
        String met = bestand.replaceFirst("\\{", "{\"lock\":\"herstelsleutel\",");
        Files.write(f.toPath(), met.getBytes(StandardCharsets.UTF_8));
        WachtzinKluis k4 = new WachtzinKluis(f, "vault");
        k4.openMet("correct paard batterij");
        k4.zetInhoud("{\"n\":2}"); k4.bewaar();
        String na = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
        check(na.contains("\"lock\":\"herstelsleutel\""), "onbekend veld blijft bij bewaren");
        WachtzinKluis k5 = new WachtzinKluis(f, "vault"); k5.openMet("correct paard batterij");
        check("{\"n\":2}".equals(k5.inhoud()), "nieuwe inhoud na bewaren");
        // Veranderd bestand
        org.json.JSONObject o = new org.json.JSONObject(na);
        byte[] data = Base64.getDecoder().decode(o.getString("data")); data[20] ^= 1;
        Files.write(f.toPath(), o.put("data", Base64.getEncoder().encodeToString(data)).toString().getBytes(StandardCharsets.UTF_8));
        check(gooit(() -> new WachtzinKluis(f, "vault").openMet("correct paard batterij"), SecurityException.class), "veranderd bestand: dicht");
        // Formaat: rondes buiten de grenzen en een ander formaat weigeren
        Files.write(f.toPath(), o.put("iter", 10).toString().getBytes(StandardCharsets.UTF_8));
        check(gooit(() -> new WachtzinKluis(f, "vault").openMet("x"), java.io.IOException.class), "te weinig rondes: geweigerd");
        Files.write(f.toPath(), "geen json".getBytes(StandardCharsets.UTF_8));
        check(gooit(() -> new WachtzinKluis(f, "vault").openMet("x"), java.io.IOException.class), "kapot bestand: IOException");
        // Bestand zoals een andere app het schrijft (eigen PBKDF2 en AES-GCM van Java), door de kern geopend
        byte[] zout = new byte[16]; r.nextBytes(zout);
        byte[] key = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new javax.crypto.spec.PBEKeySpec("wachtzin van een andere app".toCharArray(), zout, 310000, 256)).getEncoded();
        byte[] nonce = new byte[12]; r.nextBytes(nonce);
        javax.crypto.Cipher c = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        c.init(javax.crypto.Cipher.ENCRYPT_MODE, new javax.crypto.spec.SecretKeySpec(key, "AES"), new javax.crypto.spec.GCMParameterSpec(128, nonce));
        c.updateAAD("vault".getBytes(StandardCharsets.UTF_8));
        byte[] ct = c.doFinal("{\"masterKey\":\"x\"}".getBytes(StandardCharsets.UTF_8));
        byte[] buf = new byte[13 + ct.length]; buf[0] = 1; System.arraycopy(nonce, 0, buf, 1, 12); System.arraycopy(ct, 0, buf, 13, ct.length);
        String ec = "{\"v\":1,\"kdf\":\"pbkdf2\",\"iter\":310000,\"salt\":\"" + Base64.getEncoder().encodeToString(zout) + "\",\"data\":\"" + Base64.getEncoder().encodeToString(buf) + "\"}";
        Files.write(f.toPath(), ec.getBytes(StandardCharsets.UTF_8));
        WachtzinKluis k6 = new WachtzinKluis(f, "vault"); k6.openMet("wachtzin van een andere app");
        check("{\"masterKey\":\"x\"}".equals(k6.inhoud()), "een kluis van een andere app in hetzelfde formaat opent");
        k6.weg();
        check(!f.exists() && !k6.open(), "weg: bestand en geheugen leeg");
        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
