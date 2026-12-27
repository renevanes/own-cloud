package nl.eigencloud.app;

/**
 * Wanneer de app naar een nieuwe versie kijkt, en wanneer hij die zelf installeert. Zonder Android-klassen, zodat het te
 * testen is (UpdateRegelTest).
 */
final class UpdateRegel {
    private UpdateRegel() {}

    private static final long MINUUT = 60_000L;
    /** Op de achtergrond elke ronde van een kwartier; net iets korter, want Android start die rondes niet precies op tijd. */
    static final long RONDE = 10 * MINUUT;
    /** Zolang de app open staat. */
    static final long OPEN = 5 * MINUUT;
    /** Zo vaak langs alle plekken waar een nieuwe versie kan staan; daartussen alleen het kleine bestandje op GitHub. */
    static final long RUIM = 3 * 60 * MINUUT;
    /** Lukte installeren niet, dan pas na deze tijd nog eens: elke keer is een hele download. */
    static final long NA_FOUT = 3 * 60 * MINUUT;
    /** Zo lang uit beeld, en je bent met iets anders bezig: dan mag de app bij het openen eerst bijwerken. */
    static final long LANG_WEG = 10 * MINUUT;
    /** Zo lang nadat je de app verlaat: even iets opzoeken in een andere app sluit hem dan niet. */
    static final long NA_SLUITEN = 2 * MINUUT;

    /** Is het weer tijd? Ook als de klok van de telefoon is teruggezet. */
    static boolean tijd(long nu, long laatst, long elke) { return nu < laatst || nu - laatst >= elke; }

    static String mislukt(String versie, long nu) { return versie + "@" + nu; }

    /** Deze versie lukte net niet: nog even wachten. Een andere versie mag meteen. */
    static boolean evenNiet(String mislukt, String versie, long nu) {
        int at = mislukt == null ? -1 : mislukt.lastIndexOf('@');
        return at >= 0 && mislukt.substring(0, at).equals(versie) && !tijd(nu, Long.parseLong(mislukt.substring(at + 1)), NA_FOUT);
    }

    /** Begin je opnieuw in de app (en was je niet even weg)? Tijden sinds het starten van de telefoon; 0: nog niet weg geweest. */
    static boolean versGeopend(long weg, long nu) { return weg == 0 || nu - weg >= LANG_WEG; }
}
