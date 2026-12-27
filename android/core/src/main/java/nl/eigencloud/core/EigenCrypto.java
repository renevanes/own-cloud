package nl.eigencloud.core;

import java.security.GeneralSecurityException;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Het slot van de kluis op de telefoon ({@link Vault}): {@code [0x01][nonce 12][inhoud][controle 16]}, AES-256-GCM, hetzelfde als src/cluster/crypto.ts.
 * De rest van het rekenen met sleutels vraagt de gedeelde console-code aan {@link Rekenbrug}.
 */
final class EigenCrypto {
    private EigenCrypto() {}

    /** AES-256-GCM seal; {@code aad} may be null (an empty string is treated as no AAD, like the TS code). */
    public static byte[] seal(byte[] key, byte[] data, String aad) {
        byte[] nonce = Bytes.random(12);
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
            if (aad != null && !aad.isEmpty()) c.updateAAD(Bytes.utf8(aad));
            byte[] ctTag = c.doFinal(data);
            return Bytes.concat(new byte[] {1}, nonce, ctTag);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Versleutelen mislukt: " + e.getMessage(), e);
        }
    }

    /**
     * Opens a sealed message. Throws {@link IllegalArgumentException} ("Ongeldig versleuteld bericht") for a
     * malformed buffer and {@link SecurityException} when the key/AAD does not match or the data was altered.
     */
    public static byte[] open(byte[] key, byte[] buf, String aad) {
        if (buf == null || buf.length < 29 || buf[0] != 1) throw new IllegalArgumentException("Ongeldig versleuteld bericht");
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            byte[] nonce = new byte[12];
            System.arraycopy(buf, 1, nonce, 0, 12);
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
            if (aad != null && !aad.isEmpty()) c.updateAAD(Bytes.utf8(aad));
            return c.doFinal(buf, 13, buf.length - 13);
        } catch (AEADBadTagException e) {
            throw new SecurityException("Ontsleutelen mislukt (verkeerde sleutel of beschadigd bericht)", e);
        } catch (GeneralSecurityException e) {
            throw new SecurityException("Ontsleutelen mislukt: " + e.getMessage(), e);
        }
    }

    /** JSON.parse(open(key, buf, aad)). */
    public static Object openJson(byte[] key, byte[] buf, String aad) { return Json.parse(Bytes.utf8(open(key, buf, aad))); }
}
