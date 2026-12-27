package nl.eigencloud.core;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;
import java.util.Map;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Rekenen met sleutels voor de gedeelde console-code (src/console/telefoon/crypto.ts), die in een webweergave draait en dat zelf niet kan.
 * Alleen losse bewerkingen; bytes gaan als base64.
 */
public final class Rekenbrug {
    private Rekenbrug() {}

    /** Geeft {@code {"uit":base64}} of {@code {"fout":tekst}}; gooit nooit iets (de aanroeper is JavaScript). */
    public static String reken(String wat, String json) {
        try {
            return Json.stringify(Json.obj("uit", Bytes.base64(uit(wat, Json.parseObject(json)))));
        } catch (GeneralSecurityException | RuntimeException e) {
            return Json.stringify(Json.obj("fout", "Rekenen mislukte (" + e.getClass().getSimpleName() + ")"));
        }
    }

    /**
     * Een mailserver proberen: {@code {"url":"smtp[s]://…","bericht":{from,to,subject,text}?}} → {@code {"ok":true}} of {@code {"fout":tekst}}.
     * Zonder smtps altijd STARTTLS, zodat het wachtwoord nooit leesbaar over de lijn gaat.
     */
    public static Map<String, Object> mail(String json) {
        try {
            Map<String, Object> v = Json.parseObject(json), m = Json.map(v, "bericht");
            SmtpCheck.Relay r = SmtpCheck.parseRelayUrl(Json.str(v, "url"));
            if (r == null || r.host == null) return Json.obj("fout", "Ongeldig adres van de mailserver");
            SmtpCheck.Message bericht = m == null ? null : new SmtpCheck.Message(Json.str(m, "from"), Json.str(m, "to"), Json.str(m, "subject"), Json.str(m, "text"));
            SmtpCheck.verify(r.host, r.port, r.user, r.password, r.secure ? SmtpCheck.Security.IMPLICIT_TLS : SmtpCheck.Security.STARTTLS, 10_000, bericht);
            return Json.obj("ok", true);
        } catch (IOException | RuntimeException e) {
            return Json.obj("fout", e.getMessage() == null ? "Geen verbinding" : e.getMessage());
        }
    }

    /** SHA256withRSA met een privésleutel in PEM (PKCS#8). */
    static byte[] rsa(String pem, byte[] data) throws GeneralSecurityException {
        byte[] der = Base64.getMimeDecoder().decode(pem.replaceAll("-----[A-Z ]+-----", ""));
        Signature s = Signature.getInstance("SHA256withRSA");
        s.initSign(KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(der)));
        s.update(data);
        return s.sign();
    }

    private static byte[] uit(String wat, Map<String, Object> a) throws GeneralSecurityException {
        switch (wat) {
            case "gunzip": {
                try (java.util.zip.GZIPInputStream in = new java.util.zip.GZIPInputStream(new java.io.ByteArrayInputStream(b(a, "data")))) { return Bytes.readAll(in); }
                catch (IOException e) { throw new IllegalArgumentException(e); }
            }
            case "hash": {
                String s = Json.str(a, "soort");
                byte[] d = b(a, "data");
                if ("sha256".equals(s)) return Bytes.sha256(d);
                if ("md5".equals(s)) return Bytes.md5(d);
                if ("sha1".equals(s)) return Bytes.sha1(d);
                throw new IllegalArgumentException(s);
            }
            case "hmac": return Bytes.hmacSha256(b(a, "key"), b(a, "data"));
            case "hkdf": return hkdf(b(a, "key"), b(a, "zout"), b(a, "doel"), Json.num(a, "len").intValue());
            case "scrypt": return Scrypt.scrypt(b(a, "w"), b(a, "zout"), Json.num(a, "n").intValue(), Json.num(a, "r").intValue(), Json.num(a, "p").intValue(), Json.num(a, "len").intValue());
            case "seal": return gcm(Cipher.ENCRYPT_MODE, a);
            case "open": return gcm(Cipher.DECRYPT_MODE, a);
            case "rsa": return rsa(Json.str(a, "pem"), b(a, "data"));
            default: throw new IllegalArgumentException(wat);
        }
    }

    private static byte[] b(Map<String, Object> a, String naam) { return Bytes.fromBase64(Json.str(a, naam)); }

    private static byte[] gcm(int modus, Map<String, Object> a) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(modus, new SecretKeySpec(b(a, "key"), "AES"), new GCMParameterSpec(128, b(a, "nonce")));
        c.updateAAD(b(a, "aad"));
        return c.doFinal(b(a, "data"));
    }

    /** RFC 5869 met SHA-256. */
    private static byte[] hkdf(byte[] key, byte[] zout, byte[] doel, int len) {
        if (len < 1 || len > 255 * 32) throw new IllegalArgumentException("lengte");
        byte[] prk = Bytes.hmacSha256(zout, key), t = new byte[0], uit = new byte[len];
        for (int i = 1, n = 0; n < len; i++) {
            t = Bytes.hmacSha256(prk, Bytes.concat(t, doel, new byte[] {(byte) i}));
            int m = Math.min(32, len - n);
            System.arraycopy(t, 0, uit, n, m);
            n += m;
        }
        return uit;
    }
}
