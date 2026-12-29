package nl.eigencloud.app;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.UnrecoverableKeyException;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.X509EncodedKeySpec;

import javax.crypto.Cipher;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;

import nl.eigencloud.core.Bytes;

/**
 * Het slot op de leessleutels van de kopie ({@link Kopie}): een sleutelpaar in de beveiligde hardware van de telefoon, waarvan de helft die opent alleen
 * werkt vlak nadat jij je hebt laten zien. Zonder je vingerafdruk, gezicht of pincode krijgt dus ook de app zelf de kopie niet open. Op slot doen kan
 * zonder die vraag, zodat aanzetten er geen nodig heeft. Haalt iemand de schermvergrendeling van de telefoon, dan vervalt dit slot voorgoed en blijft
 * alleen de herstelsleutel over.
 */
final class KopieSlot {
    private KopieSlot() {}

    /** Vanaf Android 11 hoort elke keer openen bij één keer laten zien. Daarvoor kan dat niet met een pincode; dan werkt het slot nog een halve minuut. */
    private static final int TEL_S = 30;
    private static final String RSA = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding";
    // De beveiligde hardware kent bij deze vorm alleen SHA-1 voor het masker; dat is geen handtekening en hier veilig.
    private static final OAEPParameterSpec VORM = new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);

    /** Doet {@code geheim} op slot, met een nieuw sleutelpaar onder {@code alias}. */
    @SuppressWarnings("deprecation") // de opvolger bestaat pas vanaf Android 11
    static String dicht(String alias, byte[] geheim) throws GeneralSecurityException {
        Keystore.delete(alias);
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT).setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_SHA256).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP).setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= 30) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
        else b.setUserAuthenticationValidityDurationSeconds(TEL_S);
        KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore");
        g.initialize(b.build());
        // De openbare helft los van de Keystore: die zou anders ook daarvoor eerst naar je vragen.
        PublicKey los = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(g.generateKeyPair().getPublic().getEncoded()));
        Cipher c = Cipher.getInstance(RSA);
        c.init(Cipher.ENCRYPT_MODE, los, VORM);
        return Bytes.base64(c.doFinal(geheim));
    }

    /** Het slot, klaar om open te gaan. Vanaf Android 11 werkt het pas nadat {@code BiometricPrompt} het teruggaf, daarvoor vlak na het schermslot. */
    static Cipher slot(String alias) throws GeneralSecurityException, IOException {
        PrivateKey k = (PrivateKey) Keystore.open().getKey(alias, null);
        if (k == null) throw new UnrecoverableKeyException(alias);
        Cipher c = Cipher.getInstance(RSA);
        c.init(Cipher.DECRYPT_MODE, k, VORM);
        return c;
    }

    static byte[] open(Cipher slot, String dicht) throws GeneralSecurityException { return slot.doFinal(Bytes.fromBase64(dicht)); }
}
