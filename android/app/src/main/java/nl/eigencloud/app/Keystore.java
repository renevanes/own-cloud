package nl.eigencloud.app;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;

import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/**
 * De Android Keystore (beveiligde hardware van de telefoon), op één plek: {@link Biometrics} (kluis met vingerafdruk),
 * {@link DeviceSecrets} (geheimen voor de achtergrond) en {@link DienstActivity} (inloggen bij een Dienst).
 */
final class Keystore {
    private Keystore() {}

    static KeyStore open() throws GeneralSecurityException, IOException {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return ks;
    }

    /**
     * De AES-256-GCM-sleutel onder {@code alias}. Bestaat hij nog niet, dan maakt {@code create} hem aan (anders null).
     * Met {@code biometric} werkt hij alleen na een sterke biometrische controle, en vervalt hij als er een
     * vingerafdruk bijkomt.
     */
    static SecretKey aes(String alias, boolean create, boolean biometric) throws GeneralSecurityException, IOException {
        KeyStore ks = open();
        if (ks.containsAlias(alias)) return (SecretKey) ks.getKey(alias, null);
        if (!create) return null;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256);
        if (biometric) {
            spec.setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true);
            if (Build.VERSION.SDK_INT >= 30) spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        }
        g.init(spec.build());
        return g.generateKey();
    }

    /** Haalt de sleutel onder {@code alias} weg; geen fout als er geen was. */
    static void delete(String alias) {
        try { open().deleteEntry(alias); } catch (GeneralSecurityException | IOException | RuntimeException ignored) { /* er was geen sleutel */ }
    }
}
