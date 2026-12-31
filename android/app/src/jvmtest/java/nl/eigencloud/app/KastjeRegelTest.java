package nl.eigencloud.app;

public final class KastjeRegelTest {
    private static void gelijk(Object uit, Object goed) { if (!String.valueOf(goed).equals(String.valueOf(uit))) throw new AssertionError(uit + " in plaats van " + goed); }

    public static void main(String[] args) {
        gelijk(KastjeRegel.adres("192.168.1.20"), "192.168.1.20");
        gelijk(KastjeRegel.adres(" 10.0.2.2:5443 "), "10.0.2.2:5443");
        gelijk(KastjeRegel.adres("192.168.1.20:443"), "192.168.1.20");
        // Een link kan van iedereen komen: nooit naar een server op internet, of naar de telefoon zelf.
        for (String s : new String[]{null, "", "8.8.8.8", "127.0.0.1", "192.168.1.300", "192.168.1.20:0", "192.168.1.20:70000", "192.168.1.20/x", "kwaad.nl", "192.168.1.20@kwaad.nl"}) gelijk(KastjeRegel.adres(s), null);
        gelijk(KastjeRegel.getypt("https://192.168.1.20/"), "192.168.1.20");
        gelijk(KastjeRegel.getypt("EigenCloud.local"), "eigencloud.local");
        for (String s : new String[]{null, "", "jansen.nl", "cloud.jansen.nl", "https://8.8.8.8", "http://192.168.1.20:4137"}) gelijk(KastjeRegel.getypt(s), null);
        gelijk(KastjeRegel.host("10.0.2.2:5443") + " " + KastjeRegel.poort("10.0.2.2:5443") + " " + KastjeRegel.poort("10.0.2.2"), "10.0.2.2 5443 443");
        // Hetzelfde als kastje/host/kastje.py (controlecode) en src/kastje: base32 van de eerste vijf bytes.
        gelijk(KastjeRegel.code("00443214c74254b635cf84653a56d7c675be77df" + "0".repeat(24)), "ABCD EFGH");
        gelijk(KastjeRegel.code("ffffffffff" + "0".repeat(54)), "7777 7777");
        gelijk(KastjeRegel.vinger("a".repeat(64)) + " " + KastjeRegel.vinger("A".repeat(64)) + " " + KastjeRegel.vinger("a".repeat(63)), "true false false");
        gelijk(KastjeRegel.stand("HTTP/1.1 200 OK\r\nA: b\r\n\r\n{\"fase\":\"wacht\",\"vrij\":true}").get("vrij"), true);
        for (String s : new String[]{"", "HTTP/1.1 404 Not Found\r\n\r\n{\"fase\":\"wacht\"}", "HTTP/1.1 200 OK\r\n\r\n<html>", "HTTP/1.1 200 OK\r\n\r\n[]", "HTTP/1.1 200 OK\r\n\r\n{}"}) gelijk(KastjeRegel.stand(s), null);
        gelijk(KastjeRegel.aangemeld("HTTP/1.1 200 OK\r\n\r\n{\"ok\":true}"), null);
        gelijk(KastjeRegel.aangemeld("HTTP/1.1 409 Conflict\r\n\r\n{\"fout\":\"bezet\"}"), "bezet");
        for (String s : new String[]{"", "HTTP/1.1 502 Bad Gateway\r\n\r\n", "HTTP/1.1 400 -\r\n\r\n{\"fout\":\"<b>x</b>\"}"}) gelijk(KastjeRegel.aangemeld(s), "antwoord");
        gelijk(KastjeRegel.hier(0, 0), "http://127.0.77.1:20000");
        gelijk(KastjeRegel.hier(251, -1), "http://127.0.78.2:31999");
    }
}
