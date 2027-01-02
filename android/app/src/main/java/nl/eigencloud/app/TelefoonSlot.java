package nl.eigencloud.app;

import android.content.Context;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Slot;

/**
 * De sleutel voor kopieën die de app zelf op de telefoon bewaart: foto's uit je cloud, Gmail, de reservekopie
 * van je agenda. Hij staat in {@link DeviceSecrets} (Android Keystore), zonder vingerafdruk, zodat bijwerken
 * op de achtergrond kan. Weg bij "App helemaal opnieuw instellen" ({@link #wis}).
 */
final class TelefoonSlot {
    private TelefoonSlot() {}

    private static final String NAAM = "telefoon.slot";
    private static Slot huidig;

    static synchronized Slot van(Context c) {
        if (huidig != null) return huidig;
        Context app = c.getApplicationContext();
        String dicht = DeviceSecrets.dicht(app, NAAM);
        byte[] key;
        if (dicht != null) {
            String b64 = DeviceSecrets.get(app, NAAM);
            if (b64 == null) throw new IllegalStateException("De sleutel van de telefoon is niet te lezen");
            key = Bytes.fromBase64(b64);
        } else {
            key = Bytes.random(32);
            if (!DeviceSecrets.putNu(app, NAAM, Bytes.base64(key))) throw new IllegalStateException("De sleutel kon niet worden bewaard");
        }
        huidig = new Slot(key);
        return huidig;
    }

    static synchronized void vergeet() { huidig = null; }

    /** De sleutel weghalen als de kopieën van deze telefoon weggaan. */
    static synchronized void wis(Context c) {
        huidig = null;
        DeviceSecrets.remove(c.getApplicationContext(), NAAM);
    }
}
