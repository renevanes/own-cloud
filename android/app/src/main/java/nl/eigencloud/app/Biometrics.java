package nl.eigencloud.app;

import android.app.Activity;
import android.content.Context;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyPermanentlyInvalidatedException;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import nl.eigencloud.core.Bytes;

/**
 * Ontgrendelen met vingerafdruk of gezicht. De sleutel van de kluis wordt versleuteld met een sleutel in de
 * beveiligde hardware van de telefoon (Android Keystore), die alleen na biometrische controle werkt. Komt er
 * een nieuwe vingerafdruk bij, dan vervalt die sleutel en vraagt de app weer om je wachtwoordzin (of, bij een kluis
 * zonder wachtwoordzin, om je herstelsleutel).
 */
@android.annotation.TargetApi(29)
final class Biometrics {
    private Biometrics() {}

    interface Done {
        void ok(byte[] value);

        void fail(String message);
    }

    /** Eén geheim achter je vingerafdruk, met een eigen sleutel in de telefoon en eigen teksten. */
    static final class Slot {
        private final String alias, prefs, setup, title;
        /** Waarmee het zonder vingerafdruk opengaat. */
        volatile String fallback;

        private Slot(String alias, String prefs, String setup, String title, String fallback) {
            this.alias = alias;
            this.prefs = prefs;
            this.setup = setup;
            this.title = title;
            this.fallback = fallback;
        }

        private String useFallback() { return "Gebruik je " + fallback; }
    }

    /** De beheerkluis; fallback wordt "herstelsleutel" bij een kluis zonder wachtwoordzin. */
    static final Slot BEHEER = new Slot("eigen-kluis", "bio", "Voortaan ontgrendel je de beheerkluis hiermee", "Beheerkluis ontgrendelen", "wachtwoordzin");
    /** De kluis met gevoelige bestanden en notities ({@link KluisActivity}). */
    static final Slot KLUIS = new Slot("eigen-kluis-bestanden", "kluis.bio", "Voortaan open je je kluis hiermee", "Kluis openen", "wachtwoord");

    static boolean available(Context c) {
        if (Build.VERSION.SDK_INT < 29) return false;
        BiometricManager bm = c.getSystemService(BiometricManager.class);
        if (bm == null) return false;
        if (Build.VERSION.SDK_INT >= 30) return bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        return bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
    }

    static boolean enrolled(Context c, Slot s) { return Prefs.str(c, s.prefs + ".data") != null; }

    static void forget(Context c, Slot s) {
        Prefs.setStr(c, s.prefs + ".data", null);
        Prefs.setStr(c, s.prefs + ".iv", null);
        Keystore.delete(alias(c, s));
    }

    /** De kluis met bestanden hoort bij een cloud en heeft dus voor elke cloud een eigen sleutel. */
    private static String alias(Context c, Slot s) { return s == KLUIS ? s.alias + Clouds.achter(c) : s.alias; }

    private static SecretKey key(Context c, Slot s, boolean create) throws Exception { return Keystore.aes(alias(c, s), create, true); }

    /** Slaat {@code secret} op achter biometrie (vraagt één keer om je vingerafdruk). */
    static void enroll(Activity a, Slot s, byte[] secret, Done done) {
        try {
            forget(a, s);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(a, s, true));
            prompt(a, s, "Vingerafdruk instellen", s.setup, cipher, new Done() {
                @Override public void ok(byte[] unused) {
                    try {
                        byte[] ct = cipher.doFinal(secret);
                        Prefs.setStr(a, s.prefs + ".iv", Bytes.base64(cipher.getIV()));
                        Prefs.setStr(a, s.prefs + ".data", Bytes.base64(ct));
                        done.ok(null);
                    } catch (Exception e) {
                        done.fail("Instellen mislukt: " + e.getMessage());
                    }
                }

                @Override public void fail(String message) { done.fail(message); }
            });
        } catch (Exception e) {
            done.fail("Instellen mislukt: " + e.getMessage());
        }
    }

    /** Vraagt om je vingerafdruk en geeft het opgeslagen geheim terug. */
    static void unlock(Activity a, Slot s, Done done) {
        try {
            SecretKey k = key(a, s, false);
            String iv = Prefs.str(a, s.prefs + ".iv"), data = Prefs.str(a, s.prefs + ".data");
            if (k == null || iv == null || data == null) { forget(a, s); done.fail(s.useFallback()); return; }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, Bytes.fromBase64(iv)));
            prompt(a, s, s.title, null, cipher, new Done() {
                @Override public void ok(byte[] unused) {
                    try { done.ok(cipher.doFinal(Bytes.fromBase64(data))); } catch (Exception e) { done.fail("Ontgrendelen mislukt; gebruik je " + s.fallback); }
                }

                @Override public void fail(String message) { done.fail(message); }
            });
        } catch (KeyPermanentlyInvalidatedException e) {
            forget(a, s);
            done.fail("Er is een vingerafdruk bijgekomen. Ontgrendel één keer met je " + s.fallback + ".");
        } catch (Exception e) {
            done.fail("Ontgrendelen mislukt: " + e.getMessage());
        }
    }

    private static void prompt(Activity a, Slot s, String title, String subtitle, Cipher cipher, Done done) {
        a.runOnUiThread(() -> {
            BiometricPrompt.Builder b = new BiometricPrompt.Builder(a).setTitle(Taal.t(a, title))
                    .setNegativeButton(Taal.t(a, s.useFallback()), a.getMainExecutor(), (d, w) -> done.fail(s.useFallback()));
            if (subtitle != null) b.setSubtitle(Taal.t(a, subtitle));
            b.build().authenticate(new BiometricPrompt.CryptoObject(cipher), new CancellationSignal(), a.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { done.ok(null); }

                @Override public void onAuthenticationError(int code, CharSequence msg) { done.fail(String.valueOf(msg)); }
            });
        });
    }
}
