package nl.rene.kern;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Handler;
import android.view.PixelCopy;
import android.view.View;

/**
 * Kijkt wat er echt op het scherm staat (kern, sinds 2.5.0; in Tools sinds 04-12-2026: een venster bleef na opnieuw
 * openen soms helemaal zwart, terwijl de pagina zelf klaar was). Een kleine, verkleinde kopie van het deel van het venster met de
 * WebView (PixelCopy, Android 8+): is die overal één kleur, dan staat er niets op het scherm. De kopie blijft alleen even
 * in het geheugen en gaat meteen weg; er wordt niets bewaard of verstuurd. Een eigen klasse, zodat een venster op
 * Android 7 niets laadt wat daar niet bestaat: roep {@link #kijk} alleen vanaf Android 8 aan. Wat de app doet als het
 * scherm leeg is (afdeklaag weg, opnieuw tekenen, opnieuw opbouwen), beslist de app zelf.
 */
public final class BeeldControle {
    private BeeldControle() { }

    /** Breedte van de kopie in pixels: klein genoeg om snel te zijn, groot genoeg dat tekst nog kleurverschil geeft. */
    public static final int BREED = 108;
    /** Zoveel mag een kleurkanaal afwijken en toch "dezelfde kleur" zijn (JPEG-achtige ruis, verloop van de achtergrond). */
    public static final int SPELING = 10;

    /** Wat er te zien was: geen beeld (het venster heeft nog niets), effen (overal één kleur) of inhoud. */
    public static final int GEEN_BEELD = 0, EFFEN = 1, INHOUD = 2;

    /** soort = GEEN_BEELD/EFFEN/INHOUD; kleur = de kleur bij EFFEN (anders 0). Niet aangeroepen als kijken niet lukte. */
    public interface Uitkomst { void klaar(int soort, int kleur); }

    /** Soort kleur in vaste woorden voor het logboek (welke kleur precies doet er niet toe). */
    public static String kleurSoort(int kleur, int achtergrond) {
        if (dichtbij(kleur, achtergrond)) return "achtergrondkleur";
        if (dichtbij(kleur, 0xFF000000)) return "zwart";
        if (dichtbij(kleur, 0xFFFFFFFF)) return "wit";
        return "andere kleur";
    }

    public static boolean dichtbij(int a, int b) {
        return Math.abs(((a >> 16) & 0xFF) - ((b >> 16) & 0xFF)) <= SPELING && Math.abs(((a >> 8) & 0xFF) - ((b >> 8) & 0xFF)) <= SPELING
                && Math.abs((a & 0xFF) - (b & 0xFF)) <= SPELING;
    }

    public static void kijk(Activity a, View v, Handler h, Uitkomst u) {
        try {
            int w = v.getWidth(), hh = v.getHeight();
            if (w <= 0 || hh <= 0 || !v.isAttachedToWindow()) return;
            int[] xy = new int[2];
            v.getLocationInWindow(xy);
            Rect r = new Rect(xy[0], xy[1], xy[0] + w, xy[1] + hh);
            final int bw = Math.min(BREED, w), bh = Math.max(1, Math.round(hh * (float) bw / w));
            final Bitmap b = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
            PixelCopy.request(a.getWindow(), r, b, res -> {
                try {
                    if (res == PixelCopy.SUCCESS) {
                        int[] px = new int[bw * bh];
                        b.getPixels(px, 0, bw, 0, 0, bw, bh);
                        boolean e = egaal(px, SPELING);
                        u.klaar(e ? EFFEN : INHOUD, e ? px[0] : 0);
                    } else if (res == PixelCopy.ERROR_SOURCE_NO_DATA) u.klaar(GEEN_BEELD, 0); // het venster heeft (nog) geen beeld
                } catch (Throwable ignored) {
                } finally { b.recycle(); }
            }, h);
        } catch (Throwable ignored) { } // geen oppervlak (net weg uit beeld): dan weten we het niet, dus niets doen
    }

    /** Zijn alle pixels (vrijwel) dezelfde kleur? Zuiver, getest in BeeldControleTest. */
    public static boolean egaal(int[] px, int speling) {
        if (px == null || px.length == 0) return false;
        int r0 = (px[0] >> 16) & 0xFF, g0 = (px[0] >> 8) & 0xFF, b0 = px[0] & 0xFF;
        for (int p : px) {
            if (Math.abs(((p >> 16) & 0xFF) - r0) > speling) return false;
            if (Math.abs(((p >> 8) & 0xFF) - g0) > speling) return false;
            if (Math.abs((p & 0xFF) - b0) > speling) return false;
        }
        return true;
    }
}
