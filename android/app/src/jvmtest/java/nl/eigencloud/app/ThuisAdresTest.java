package nl.eigencloud.app;

import java.net.InetAddress;

public final class ThuisAdresTest {
    public static void main(String[] args) throws Exception {
        for (String a : new String[]{"192.168.1.20", "10.0.2.2", "172.16.0.1", "172.31.255.254", "169.254.3.4", "100.64.0.1", "100.127.255.1", "fe80::1", "fd12:3456::1"})
            if (!ThuisAdres.is(InetAddress.getByName(a))) throw new AssertionError(a + " hoort bij het thuisnetwerk");
        for (String a : new String[]{"127.0.0.1", "::1", "8.8.8.8", "172.32.0.1", "100.63.255.1", "100.128.0.1", "192.169.1.1", "2a01:4f8::1"})
            if (ThuisAdres.is(InetAddress.getByName(a))) throw new AssertionError(a + " hoort niet bij het thuisnetwerk");
    }
}
