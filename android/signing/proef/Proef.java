package nl.eigencloud.app;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Looper;

/** Draait op een (nagebootst) toestel met app_process: vindt de updater van de app deze APK van dezelfde maker? */
public final class Proef {
    public static void main(String[] a) throws Exception {
        Looper.prepareMainLooper();
        Class<?> t = Class.forName("android.app.ActivityThread");
        Object thread = t.getMethod("systemMain").invoke(null);
        PackageManager pm = ((Context) t.getMethod("getSystemContext").invoke(thread)).getPackageManager();
        PackageInfo mijn = pm.getPackageInfo("nl.eigencloud.app", Ondertekening.vlag());
        PackageInfo nieuw = pm.getPackageArchiveInfo(a[0], Ondertekening.vlag());
        System.out.println("MAKER=" + Ondertekening.zelfdeMaker(mijn, nieuw));
        System.exit(0);
    }
}
