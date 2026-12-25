package nl.eigencloud.app;

import android.annotation.TargetApi;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.List;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Inloggen op een ander scherm goedkeuren met deze telefoon (src/security/telefoon.ts). De sleutel zit in de beveiligde
 * hardware van de telefoon, kan daar niet uit, en werkt per keer alleen na je vingerafdruk, gezicht of schermvergrendeling.
 * Een pagina in de app kan hooguit vragen om te koppelen; goedkeuren gebeurt altijd in {@link GoedkeurActivity}.
 */
@TargetApi(29)
final class Goedkeuren {
    private Goedkeuren() {}

    private static final String ALIAS = "eigen-goedkeuren", SLEUTEL = "goedkeuren.sleutel";
    private static final int OOK_SCHERMSLOT = BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    /** De laatste vraag die we al lieten zien: die komt niet nog eens vanzelf in beeld. */
    private static volatile String getoond = "";
    private static volatile boolean bezig;

    interface Klaar {
        void goed(String handtekening);

        void fout(String uitleg);
    }

    /** Vanaf Android 11 mag ook de schermvergrendeling; Android 10 kan het alleen met een vingerafdruk of gezicht. */
    static boolean kan(Context c) {
        if (Build.VERSION.SDK_INT < 30) return Biometrics.available(c);
        BiometricManager bm = c.getSystemService(BiometricManager.class);
        return bm != null && bm.canAuthenticate(OOK_SCHERMSLOT) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    /** Naam van de sleutel in de cloud, of null als deze telefoon niet is ingesteld. */
    static String sleutel(Context c) { return Prefs.str(c, SLEUTEL); }

    static void vergeet(Context c) {
        Prefs.setStr(c, SLEUTEL, null);
        Keystore.delete(ALIAS + Clouds.achter(c));
    }

    /** Een nieuwe sleutel maken en daarmee de vraag van de cloud ondertekenen. {@code melder} krijgt een gebeurtenis voor de pagina. */
    static void koppel(Activity a, String vraag, java.util.function.Consumer<Object> melder) {
        try {
            if (!kan(a)) throw new GeneralSecurityException("Zet eerst een schermvergrendeling of vingerafdruk aan");
            vergeet(a);
            KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
            KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(ALIAS + Clouds.achter(a), KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).setUserAuthenticationRequired(true);
            if (Build.VERSION.SDK_INT >= 30) spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
            g.initialize(spec.build());
            byte[] publiek = g.generateKeyPair().getPublic().getEncoded();
            String id = Bytes.hex(MessageDigest.getInstance("SHA-256").digest(publiek)).substring(0, 32);
            teken(a, "Deze telefoon instellen", "Voortaan keur je inloggen hiermee goed", "eigen-cloud-koppelen\n" + vraag, new Klaar() {
                @Override public void goed(String handtekening) {
                    Prefs.setStr(a, SLEUTEL, id);
                    melder.accept(Json.obj("type", "koppelen", "publicKey", b64(publiek), "handtekening", handtekening, "label", Build.MANUFACTURER + " " + Build.MODEL));
                }

                @Override public void fout(String uitleg) {
                    vergeet(a);
                    melder.accept(Json.obj("type", "koppelen", "error", uitleg));
                }
            });
        } catch (GeneralSecurityException | RuntimeException e) {
            vergeet(a);
            melder.accept(Json.obj("type", "koppelen", "error", "Instellen lukte niet: " + e.getMessage()));
        }
    }

    static void goed(Activity a, String id, String getal, Klaar klaar) {
        teken(a, "Inloggen goedkeuren", "Alleen als jij dit zelf bent", "eigen-cloud-inloggen\n" + id + "\n" + getal, klaar);
    }

    private static String b64(byte[] b) { return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP); }

    /** Ondertekenen na je vingerafdruk of schermvergrendeling. Op de UI-thread. */
    private static void teken(Activity a, String titel, String uitleg, String tekst, Klaar klaar) {
        try {
            PrivateKey k = (PrivateKey) Keystore.open().getKey(ALIAS + Clouds.achter(a), null);
            if (k == null) { vergeet(a); klaar.fout("Deze telefoon is niet meer ingesteld. Doe dat opnieuw bij Instellingen, Beveiliging."); return; }
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initSign(k);
            BiometricPrompt.Builder b = new BiometricPrompt.Builder(a).setTitle(Taal.t(a, titel)).setSubtitle(Taal.t(a, uitleg));
            if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(OOK_SCHERMSLOT);
            else b.setNegativeButton(Taal.t(a, "Annuleren"), a.getMainExecutor(), (d, w) -> klaar.fout("Geannuleerd"));
            b.build().authenticate(new BiometricPrompt.CryptoObject(s), new CancellationSignal(), a.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                    String handtekening;
                    try {
                        Signature mag = r.getCryptoObject().getSignature();
                        mag.update(Bytes.utf8(tekst));
                        handtekening = b64(mag.sign());
                    } catch (GeneralSecurityException | RuntimeException e) {
                        klaar.fout("Bevestigen lukte niet: " + e.getMessage());
                        return;
                    }
                    klaar.goed(handtekening);
                }

                @Override public void onAuthenticationError(int code, CharSequence melding) { klaar.fout(String.valueOf(melding)); }
            });
        } catch (KeyPermanentlyInvalidatedException e) {
            vergeet(a);
            klaar.fout("De beveiliging van je telefoon is veranderd. Stel hem opnieuw in bij Instellingen, Beveiliging.");
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            klaar.fout("Bevestigen lukte niet: " + e.getMessage());
        }
    }

    /** Vraagt er iemand om goedkeuring? Dan het scherm openen. De app doet dit zolang hij in beeld is. Niet op de UI-thread. */
    static void kijk(Activity a) {
        if (bezig || sleutel(a) == null) return;
        bezig = true;
        try {
            int cloud = Clouds.nr(a);
            CloudApi api = CloudApi.fromApp(Clouds.in(a, cloud));
            if (api == null) return;
            List<Object> vragen = Json.listAt(api.getOrNull("/api/security/telefoon/vragen"), "vragen");
            for (Object v : vragen) {
                String id = Json.str(v, "id");
                if (id == null || getoond.contains(id)) continue;
                Number over = Json.num(v, "over");
                a.runOnUiThread(() -> {
                    if (a.isFinishing() || !a.hasWindowFocus()) return; // niet meer in beeld: de volgende keer
                    onthoud(id);
                    a.startActivity(new Intent(a, GoedkeurActivity.class).putExtra("id", id).putExtra(MainActivity.EXTRA_CLOUD, cloud).putExtra("apparaat", Json.str(v, "apparaat")).putExtra("ip", Json.str(v, "ip"))
                            .putExtra("zelfde", Json.truthy(Json.path(v, "zelfdeNetwerk"))).putExtra("over", over == null ? 0L : over.longValue()));
                });
                return;
            }
        } catch (IOException | RuntimeException e) {
            // geen verbinding: zo weer
        } finally {
            bezig = false;
        }
    }

    /** Je tikte op een melding: een vraag die je eerder wegklikte, mag dan weer in beeld. */
    static void opnieuw() { getoond = ""; }

    private static void onthoud(String id) { getoond = getoond.length() > 2000 ? id : getoond + " " + id; }
}
