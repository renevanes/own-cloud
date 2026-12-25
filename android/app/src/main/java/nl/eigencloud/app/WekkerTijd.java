package nl.eigencloud.app;

import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.TimeZone;

/** Wanneer gaat een radiowekker de volgende keer af? Zonder Android, zodat het getest kan worden. */
final class WekkerTijd {
    private WekkerTijd() {}

    /** @param dagen welke dagen: 1 = maandag, 2 = dinsdag, 4 = woensdag … 64 = zondag; 0 = één keer, de eerstvolgende keer dat het zo laat is. */
    static long volgende(long nu, TimeZone zone, int uur, int minuut, int dagen) {
        Calendar c = new GregorianCalendar(zone);
        for (int over = 0; over <= 8; over++) {
            // Elke dag opnieuw vanaf nu rekenen: dan klopt de tijd ook als de klok die nacht een uur verspringt.
            c.setTimeInMillis(nu);
            c.add(Calendar.DAY_OF_MONTH, over);
            c.set(Calendar.HOUR_OF_DAY, uur);
            c.set(Calendar.MINUTE, minuut);
            c.set(Calendar.SECOND, 0);
            c.set(Calendar.MILLISECOND, 0);
            long t = c.getTimeInMillis();
            int dag = (c.get(Calendar.DAY_OF_WEEK) + 5) % 7; // maandag = 0
            if (t > nu && (dagen == 0 || (dagen >> dag & 1) == 1)) return t;
        }
        return Long.MAX_VALUE;
    }

    /** Van zacht naar gewoon in een minuut. Het oor hoort kwadratisch als gelijkmatig. */
    static float volume(long sinds) {
        float deel = Math.min(1f, Math.max(0f, sinds / 60_000f)), v = 0.2f + 0.8f * deel;
        return v * v;
    }
}
