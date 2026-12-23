package nl.eigencloud.app;

public final class UpdateStandTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] args) {
        check(UpdateStand.procent(0, 0) == 0 && UpdateStand.procent(50, 200) == 25 && UpdateStand.procent(300, 200) == 100, "percentage blijft tussen 0 en 100");
        check(UpdateStand.procent(150L * 1024 * 1024, 200L * 1024 * 1024) == 75, "ook bij grote bestanden");
        UpdateStand tien = new UpdateStand("2.0", UpdateStand.OPHALEN, 10), elf = new UpdateStand("2.0", UpdateStand.OPHALEN, 11);
        check(tien.tonen(null, 0), "de eerste altijd");
        check(!elf.tonen(tien, 100) && elf.tonen(tien, 600), "percentages niet te snel achter elkaar");
        check(!tien.tonen(tien, 9_000), "hetzelfde niet nog eens");
        check(new UpdateStand("2.0", UpdateStand.INSTALLEREN, 100).tonen(elf, 0) && new UpdateStand("2.0", UpdateStand.WACHT, 11).tonen(elf, 0), "een andere fase meteen");
        for (String f : new String[] { UpdateStand.OPHALEN, UpdateStand.WACHT, UpdateStand.WIFI, UpdateStand.LATER, UpdateStand.HALF }) {
            UpdateStand s = new UpdateStand("2.0", f, 42);
            check(s.titel().contains("2.0") && s.tekst().contains("42%"), f + ": versie en percentage staan erin");
        }
        check(elf.bezig() && !new UpdateStand("2.0", UpdateStand.WIFI, 42).bezig(), "wachten op wifi is niet bezig");
    }
}
