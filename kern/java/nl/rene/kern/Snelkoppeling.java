package nl.rene.kern;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Base64;

import java.util.ArrayList;
import java.util.List;

/**
 * Snelkoppelingen op het startscherm (vastzetten, Android 8+) en snelle keuzes bij lang drukken op het app-icoon
 * (Android 7.1+). Wat de snelkoppeling opent, bepaalt de app met haar eigen Intent (een geheim van de installatie
 * erin zetten mag; de kern kijkt er niet in). Antwoord van {@link #vastzetten}: "" of een foutcode.
 */
public final class Snelkoppeling {
    private Snelkoppeling() { }

    public static final String OUD = "oud", GEEN_STEUN = "geen-steun", MISLUKT = "mislukt";
    /** Hooguit zoveel snelle keuzes (Android toont er meestal 4). */
    public static final int MAX_SNEL = 4;
    /** Hooguit zo groot mag een PNG voor een icoon zijn. */
    public static final int MAX_PNG = 512 * 1024;

    // ---------- zuiver (VoorlezenTest/SnelkoppelingTest) ----------

    /** De korte naam: hooguit max tekens, zonder half teken aan het eind; leeg = de id. */
    public static String korteNaam(String label, String id, int max) {
        String n = label == null || label.trim().isEmpty() ? (id == null ? "" : id) : label.trim();
        if (n.length() <= max) return n;
        int e = max;
        if (e > 0 && Character.isHighSurrogate(n.charAt(e - 1))) e--;
        return n.substring(0, e);
    }

    /** Een id die de app zelf kiest: letters, cijfers, - en _, hooguit 60 tekens. */
    public static boolean geldigeId(String id) { return id != null && id.matches("[A-Za-z0-9_-]{1,60}"); }

    // ---------- iconen ----------

    /** Een getekend icoon: gekleurde achtergrond met een symbool (emoji of letter) in het wit. */
    public static Icon getekend(String kleur, String symbool) {
        int size = Build.VERSION.SDK_INT >= 26 ? 432 : 192; // adaptief: 108dp met een veilige zone van 72dp
        Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(b);
        int bg;
        try { bg = Color.parseColor(kleur); } catch (Exception e) { bg = Color.parseColor("#1E5AA8"); }
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(bg);
        if (Build.VERSION.SDK_INT >= 26) cv.drawRect(0, 0, size, size, p);
        else cv.drawCircle(size / 2f, size / 2f, size / 2f, p);
        Paint t = new Paint(Paint.ANTI_ALIAS_FLAG);
        t.setColor(Color.WHITE);
        t.setTextAlign(Paint.Align.CENTER);
        String g = symbool == null || symbool.isEmpty() ? "★" : symbool;
        float target = Build.VERSION.SDK_INT >= 26 ? size * 0.36f : size * 0.5f; // binnen de veilige zone
        t.setTextSize(target);
        Rect r = new Rect();
        t.getTextBounds(g, 0, g.length(), r);
        if (r.width() > target * 1.2f) t.setTextSize(target * target * 1.2f / r.width());
        t.getTextBounds(g, 0, g.length(), r);
        cv.drawText(g, size / 2f, size / 2f - r.exactCenterY(), t);
        return Build.VERSION.SDK_INT >= 26 ? Icon.createWithAdaptiveBitmap(b) : Icon.createWithBitmap(b);
    }

    /** Een icoon uit een PNG (base64, eventueel als data:-adres); null als het niet kan of te groot is. */
    public static Icon uitPng(String pngBase64) {
        if (pngBase64 == null || pngBase64.length() > MAX_PNG * 4 / 3 + 64) return null;
        try {
            int i = pngBase64.indexOf(',');
            byte[] bytes = Base64.decode(i >= 0 ? pngBase64.substring(i + 1) : pngBase64, Base64.DEFAULT);
            if (bytes.length > MAX_PNG) return null;
            Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (bmp == null) return null;
            return Build.VERSION.SDK_INT >= 26 ? Icon.createWithAdaptiveBitmap(bmp) : Icon.createWithBitmap(bmp);
        } catch (Throwable e) { return null; }
    }

    // ---------- snelkoppelingen ----------

    public static ShortcutInfo info(Context c, String id, String label, Intent intent, Icon icoon, int rang) {
        ShortcutInfo.Builder b = new ShortcutInfo.Builder(c, id).setShortLabel(korteNaam(label, id, 20)).setLongLabel(korteNaam(label, id, 40))
                .setIntent(intent).setRank(Math.max(0, rang));
        if (icoon != null) b.setIcon(icoon);
        return b.build();
    }

    public static boolean kanVastzetten(Context c) {
        if (Build.VERSION.SDK_INT < 26) return false;
        try { ShortcutManager sm = c.getSystemService(ShortcutManager.class); return sm != null && sm.isRequestPinShortcutSupported(); }
        catch (Throwable e) { return false; }
    }

    /** Vraagt het startscherm om de snelkoppeling: "" bij succes, anders {@link #OUD}, {@link #GEEN_STEUN} of {@link #MISLUKT}. */
    public static String vastzetten(Context c, ShortcutInfo s) {
        if (Build.VERSION.SDK_INT < 26) return OUD;
        if (!kanVastzetten(c)) return GEEN_STEUN;
        try { return c.getSystemService(ShortcutManager.class).requestPinShortcut(s, null) ? "" : MISLUKT; }
        catch (Throwable e) { return MISLUKT; }
    }

    /** De snelle keuzes bij lang drukken op het app-icoon (de eerste {@link #MAX_SNEL}). */
    public static void snel(Context c, List<ShortcutInfo> lijst) {
        if (Build.VERSION.SDK_INT < 25 || lijst == null) return;
        try {
            ShortcutManager sm = c.getSystemService(ShortcutManager.class);
            if (sm == null) return;
            int max = Math.min(MAX_SNEL, sm.getMaxShortcutCountPerActivity());
            sm.setDynamicShortcuts(new ArrayList<>(lijst.subList(0, Math.min(max, lijst.size()))));
        } catch (Throwable ignored) { }
    }

    /** Laat Android weten dat de snelkoppeling gebruikt is (betere volgorde). */
    public static void gebruikt(Context c, String id) {
        if (Build.VERSION.SDK_INT < 25 || id == null) return;
        try { ShortcutManager sm = c.getSystemService(ShortcutManager.class); if (sm != null) sm.reportShortcutUsed(id); } catch (Throwable ignored) { }
    }
}
