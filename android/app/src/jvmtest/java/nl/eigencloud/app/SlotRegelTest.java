package nl.eigencloud.app;

public final class SlotRegelTest {
    private static final long M = 60_000L, T = 1_000_000L;
    private static final Object MAIL = "mail", SLOT = "slot", KLUIS = "kluis";

    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    /** De app staat open en is ontgrendeld, met alleen het scherm MAIL in beeld. */
    private static SlotRegel open() {
        SlotRegel r = new SlotRegel();
        r.gestart(MAIL);
        r.terug(T - 100_000, 0);
        check(!r.open(), "begint op slot");
        r.ontgrendeld();
        return r;
    }

    /** Android meldt netjes dat het scherm uit beeld is, en dan weer erin. */
    private static boolean naWeg(long duur, long na, Runnable[] eerst, SlotRegel r) {
        for (Runnable x : eerst) x.run();
        r.gestopt(MAIL, false, T);
        r.gestart(MAIL);
        r.terug(T + duur, na);
        return r.open();
    }

    private static boolean naWeg(long duur, long na) { return naWeg(duur, na, new Runnable[0], open()); }

    private static boolean naCamera(long duur, long na) {
        SlotRegel r = open();
        return naWeg(duur, na, new Runnable[]{() -> r.uitstap(T - 300), () -> r.verlaat(T - 100)}, r);
    }

    public static void main(String[] args) {
        check(!naWeg(0, 0) && !naWeg(1, 0), "elke keer");
        check(naWeg(5 * M - 1, 5) && !naWeg(5 * M, 5), "na vijf minuten");
        check(naCamera(2 * M, 0), "terug van de camera");
        check(!naCamera(5 * M, 0), "te lang weg met de camera open");
        check(naCamera(10 * M, 15), "de ruimste van de twee geldt");
        check(SlotRegel.keuze(15) == 15 && SlotRegel.keuze(0) == 0 && SlotRegel.keuze(9999) == 0 && SlotRegel.keuze(-1) == 0, "onbekend is elke keer");
        snelTerug();
        nietWeg();
        druk();
        System.out.println("ok");
    }

    /** Terug voordat Android meldde dat het scherm uit beeld was. */
    private static void snelTerug() {
        SlotRegel r = open();
        r.terug(T, 0);
        check(r.open(), "niet weg geweest: open blijven");
        r.verlaat(T);
        r.terug(T + 400, 0);
        check(!r.open(), "naar het beginscherm en meteen terug");

        r = open();
        r.verlaat(T);
        r.terug(T + 400, 1);
        check(r.open(), "pas na een minuut: dan nu nog niet");
        r.verlaat(T + 1000);
        r.gestopt(MAIL, false, T + 9000);
        r.gestart(MAIL);
        r.terug(T + 1000 + M, 1);
        check(!r.open(), "de minuut loopt vanaf het vertrek, niet vanaf de late melding");

        r = open();
        r.weg(T);
        r.terug(T + 200, 0);
        check(!r.open(), "scherm van de telefoon uit en weer aan");

        r = open();
        r.uitstap(T);
        r.verlaat(T + 100);
        r.terug(T + 500, 0);
        check(r.open(), "bestandskiezer open en meteen weer dicht");
        r.verlaat(T + 600);
        r.terug(T + 900, 0);
        check(!r.open(), "daarna gewoon weggaan telt weer");

        r = open();
        r.uitstap(T);
        r.verlaat(T + 100);
        r.gestopt(MAIL, false, T + 9000);
        r.gestart(MAIL);
        r.terug(T + 20_000, 0);
        check(r.open(), "camera op een druk toestel: de late melding maakt het geen gewoon vertrek");
    }

    /** Wat de app zelf over het scherm heen opent is geen vertrek. */
    private static void nietWeg() {
        SlotRegel r = open();
        r.eroverheen(T);
        r.verlaat(T + 100);
        r.gestart(KLUIS);
        r.terug(T + 200, 0);
        r.gestopt(MAIL, false, T + 900);
        check(r.open(), "naar een ander scherm van de app");
        r.verlaat(T + 1000);
        r.terug(T + 1300, 0);
        check(!r.open(), "en vandaar naar het beginscherm");

        r = open();
        r.verlaat(T);
        r.beantwoord();
        r.terug(T + 5000, 0);
        check(r.open(), "een toestemming beantwoord");

        r = open();
        r.eroverheen(T);
        r.verlaat(T + 100);
        r.gestopt(MAIL, false, T + 3000);
        r.gestart(MAIL);
        r.terug(T + 9000, 0);
        check(!r.open(), "delen met een andere app: dan ben je wel weg");

        r = open();
        r.gestopt(MAIL, true, T);
        r.gestart(MAIL);
        r.terug(T + 100, 0);
        check(r.open(), "hetzelfde scherm in een andere vorm");
    }

    /** Net ontgrendeld en meteen weer weg, terwijl Android het slotscherm nog niet heeft opgeruimd. */
    private static void druk() {
        SlotRegel r = new SlotRegel();
        r.gestart(MAIL);
        r.terug(T, 0);
        r.eroverheen(T + 1); // het slotscherm is ook een eigen scherm
        r.gestart(SLOT);
        r.terug(T + 100, 0);
        r.ontgrendeld();
        r.gestopt(MAIL, false, T + 900);
        check(r.open(), "de melding over het scherm eronder komt na het ontgrendelen");
        r.gestart(MAIL);
        r.terug(T + 1000, 0);
        r.vooraan(s -> s == SLOT);
        r.terug(T + 1000, 0);
        check(r.open(), "ontgrendeld blijft open");
        r.gestopt(MAIL, false, T + 1500); // zonder dat Android een vertrek meldt, zoals bij het vegen tussen apps
        r.gestart(MAIL);
        r.terug(T + 2000, 0);
        check(!r.open(), "een gesloten slotscherm houdt de app niet in beeld");
        r.gestopt(SLOT, false, T + 9000);
        r.ontgrendeld();
        r.terug(T + 9100, 0);
        check(r.open(), "en telt later niet alsnog als vertrek");

        r = open();
        r.eroverheen(T);
        r.ontgrendeld();
        r.verlaat(T + 500);
        r.terug(T + 900, 0);
        check(!r.open(), "een oud eigen scherm verbergt een vertrek na het ontgrendelen niet");
    }
}
