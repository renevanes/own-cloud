package nl.eigencloud.core;

import java.security.GeneralSecurityException;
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

    private static byte[] uit(String wat, Map<String, Object> a) throws GeneralSecurityException {
        switch (wat) {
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
            case "seal": return gcm(Cipher.ENCRYPT_MODE, a);
            case "open": return gcm(Cipher.DECRYPT_MODE, a);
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
