package nl.rene.kern;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Build;
import android.os.Bundle;
import android.os.Process;

import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * De kant die het model heeft (zie {@link Embedden}). In het manifest van de aanbiedende app:
 * {@code <provider android:name="nl.rene.kern.EmbedAanbieder" android:authorities="<pakket>.kern.embedden"
 * android:exported="true" />}. Geëxporteerd, maar elke vraag controleert wie het vraagt: dezelfde app, of een app die met
 * naam en certificaat is toegelaten ({@link Embedden#toestaan}). Er zijn geen gegevens te lezen of te schrijven; alleen
 * {@code call("embed")}.
 */
public final class EmbedAanbieder extends ContentProvider {

    @Override public boolean onCreate() { return true; }

    /** Een geweigerde vraag hooguit eens per uur in het logboek (elke app kan vragen). */
    private static volatile long gelogd;

    @Override public Bundle call(String method, String arg, Bundle extras) {
        Context c = getContext();
        try {
            if (!Embedden.METHODE.equals(method) || c == null) return fout(Embedden.ONGELDIG);
            try { Embedden.KLAAR.await(5, TimeUnit.SECONDS); } catch (InterruptedException e) { return fout(Embedden.MISLUKT); }
            int uid = Binder.getCallingUid();
            boolean zelf = uid == Process.myUid();
            if (!zelf && !toegelaten(c, uid)) {
                long nu = System.currentTimeMillis();
                if (nu - gelogd > 3_600_000L) { gelogd = nu; Kern.log(c, "AI", "embedden voor een andere app: niet toegelaten"); }
                return fout(Embedden.GEWEIGERD);
            }
            if (!zelf && !Embedden.magNu(c)) return fout(Embedden.UIT);
            Embedden.Motor m = Embedden.motor();
            if (m == null) return fout(Embedden.GEEN_MODEL);
            List<String> teksten = extras == null ? null : extras.getStringArrayList("teksten");
            int dims = extras == null ? 0 : extras.getInt("dims", 0);
            String f = Embedden.controleer(teksten, dims);
            if (!f.isEmpty()) return fout(f);
            long id = Binder.clearCallingIdentity(); // het model en zijn bestanden horen bij deze app
            try {
                List<float[]> v = m.embed(c, new ArrayList<>(teksten), dims);
                if (v == null || v.size() != teksten.size()) return fout(Embedden.MISLUKT);
                Bundle uit = new Bundle();
                uit.putFloatArray("v", Embedden.plat(v, dims));
                uit.putString("model", m.model(c));
                return uit;
            } finally {
                Binder.restoreCallingIdentity(id);
            }
        } catch (Embedden.Fout e) {
            return fout(e.code);
        } catch (Throwable t) {
            if (c != null) Kern.log(c, "AI", "embedden voor een andere app: mislukt (" + t.getClass().getSimpleName() + ")");
            return fout(Embedden.MISLUKT);
        }
    }

    private static Bundle fout(String code) { Bundle b = new Bundle(); b.putString("fout", code); return b; }

    /** Hoort deze uid bij een toegelaten app met het juiste certificaat? */
    static boolean toegelaten(Context c, int uid) {
        try {
            PackageManager pm = c.getPackageManager();
            String[] pakketten = pm.getPackagesForUid(uid);
            if (pakketten == null) return false;
            for (String p : pakketten) {
                for (String h : Embedden.vingerafdrukken(p)) if (heeftCertificaat(pm, p, h)) return true;
            }
        } catch (Throwable ignored) { }
        return false;
    }

    static boolean heeftCertificaat(PackageManager pm, String pakket, String hex) throws Exception {
        byte[] doel = bytes(hex);
        if (Build.VERSION.SDK_INT >= 28) return pm.hasSigningCertificate(pakket, doel, PackageManager.CERT_INPUT_SHA256);
        @SuppressWarnings("deprecation")
        PackageInfo pi = pm.getPackageInfo(pakket, PackageManager.GET_SIGNATURES);
        @SuppressWarnings("deprecation")
        Signature[] s = pi.signatures;
        if (s == null || s.length != 1) return false; // meer ondertekenaars: niet raden welke telt
        return MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(s[0].toByteArray()), doel);
    }

    static byte[] bytes(String hex) {
        byte[] b = new byte[hex.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
        return b;
    }

    // Geen gegevens: alles hieronder doet niets
    @Override public Cursor query(Uri uri, String[] p, String s, String[] a, String o) { return null; }
    @Override public String getType(Uri uri) { return null; }
    @Override public Uri insert(Uri uri, ContentValues v) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
