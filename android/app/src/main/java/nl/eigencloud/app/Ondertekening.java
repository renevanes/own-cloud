package nl.eigencloud.app;

import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;

import java.util.Arrays;

/**
 * Komt een download van dezelfde maker als de geïnstalleerde app? Vanaf Android 9 mag een app van sleutel wisselen als de
 * oude sleutel de nieuwe als opvolger aanwijst; Android controleert dat bewijs zelf bij het lezen van de APK. Andersom mag
 * niet: na de wissel is een APK met alleen de oude sleutel een vreemde. Zie android/signing/README.md.
 */
final class Ondertekening {
    private Ondertekening() {}

    /** Android 9 leest de handtekening van een los APK-bestand alleen als ook de oude vlag erbij staat. */
    @SuppressWarnings("deprecation")
    static int vlag() { return PackageManager.GET_SIGNATURES | (Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : 0); }

    /** Beide gelezen met {@link #vlag()}. Bij twijfel (niets te lezen) altijd nee. */
    @SuppressWarnings("deprecation")
    static boolean zelfdeMaker(PackageInfo mijn, PackageInfo nieuw) {
        if (mijn == null || nieuw == null) return false;
        if (Build.VERSION.SDK_INT < 28) return gelijk(mijn.signatures, nieuw.signatures);
        SigningInfo a = mijn.signingInfo, b = nieuw.signingInfo;
        if (a == null || b == null) return false;
        Signature[] nu = a.getApkContentsSigners();
        if (gelijk(nu, b.getApkContentsSigners())) return true;
        if (nu == null || nu.length != 1 || b.hasMultipleSigners()) return false;
        Signature[] voorgangers = b.getSigningCertificateHistory();
        return voorgangers != null && Arrays.asList(voorgangers).contains(nu[0]);
    }

    private static boolean gelijk(Signature[] a, Signature[] b) { return a != null && a.length > 0 && Arrays.equals(a, b); }
}
