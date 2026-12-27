package nl.eigencloud.app;

import java.net.Inet4Address;
import java.net.InetAddress;

/** Welke adressen Android 17 tot je thuisnetwerk rekent (developer.android.com, "Local network definition"). */
final class ThuisAdres {
    private ThuisAdres() {}

    static boolean is(InetAddress a) {
        if (a.isLoopbackAddress()) return false; // de telefoon zelf
        if (a.isSiteLocalAddress() || a.isLinkLocalAddress()) return true;
        byte[] b = a.getAddress();
        if (a instanceof Inet4Address) return (b[0] & 0xff) == 100 && (b[1] & 0xc0) == 64; // 100.64.0.0/10
        return (b[0] & 0xfe) == 0xfc; // fc00::/7: eigen IPv6-adressen van een netwerk
    }
}
