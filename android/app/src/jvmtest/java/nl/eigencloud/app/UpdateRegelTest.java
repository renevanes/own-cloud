package nl.eigencloud.app;

public final class UpdateRegelTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] args) {
        long min = 60_000L, nu = 1_800_000_000_000L;
        check(UpdateRegel.tijd(nu, 0, UpdateRegel.RONDE), "nog nooit gekeken: nu");
        check(UpdateRegel.tijd(nu, nu - 13 * min, UpdateRegel.RONDE), "elke ronde van een kwartier, ook als die iets eerder begint");
        check(!UpdateRegel.tijd(nu, nu - 3 * min, UpdateRegel.RONDE), "niet bij elke nieuwe foto");
        check(!UpdateRegel.tijd(nu, nu - 60 * min, UpdateRegel.RUIM) && UpdateRegel.tijd(nu, nu - 181 * min, UpdateRegel.RUIM), "alle plekken eens per drie uur");
        check(UpdateRegel.tijd(nu, nu + 5 * min, UpdateRegel.RUIM), "klok teruggezet: gewoon kijken");

        String m = UpdateRegel.mislukt("1.222", nu);
        check(UpdateRegel.evenNiet(m, "1.222", nu + 15 * min), "niet elk kwartier dezelfde download die toch niet lukt");
        check(!UpdateRegel.evenNiet(m, "1.222", nu + 181 * min), "later wel weer");
        check(!UpdateRegel.evenNiet(m, "1.223", nu + min), "een volgende versie meteen");
        check(!UpdateRegel.evenNiet(null, "1.222", nu), "nooit mislukt");
        check(UpdateRegel.evenNiet(UpdateRegel.mislukt("1.0@proef", nu), "1.0@proef", nu), "het tijdstip staat na de laatste @");

        check(UpdateRegel.versGeopend(0, 5 * min), "net gestart");
        check(!UpdateRegel.versGeopend(20 * min, 23 * min), "even in een andere app: je bent nog bezig");
        check(UpdateRegel.versGeopend(20 * min, 31 * min), "lang weg geweest");
    }
}
