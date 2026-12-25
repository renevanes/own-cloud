package nl.eigencloud.app;

public final class CloudSleutelTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] a) {
        eersteCloudHoudtZijnNamen();
        watBijEenCloudHoortStaatApart();
        watBijDeTelefoonHoortBlijftBijLoskoppelen();
    }

    private static void eersteCloudHoudtZijnNamen() {
        for (String k : new String[]{"cloudUrl", "backupPhotos", "mark.images.added", "calendar", "push.token", "cloud.login"}) check(k.equals(CloudSleutel.van(0, k)), k);
    }

    private static void watBijEenCloudHoortStaatApart() {
        for (String k : new String[]{"cloudUrl", "cloud.login", "backupPhotos", "backup.last", "mark.images.added", "map.12.video.id", "calendar.last", "contacts", "notify", "meldingen.na",
                "taken.herinneringen", "push.token", "kluis.id", "kluis.bio.data", "goedkeuren.sleutel", "widget.agenda", "bereikbaar.sinds", "sync.error", "fotos.months", "agenda.skipFollowed"}) {
            check(!k.equals(CloudSleutel.van(1, k)), k);
            check(!CloudSleutel.van(1, k).equals(CloudSleutel.van(11, k)), k);
            check(CloudSleutel.bij(1, CloudSleutel.van(1, k)), k);
            check(!CloudSleutel.bij(1, CloudSleutel.van(11, k)), k);
            check(!CloudSleutel.bij(1, CloudSleutel.van(0, k)), k);
            check(!CloudSleutel.bij(0, CloudSleutel.van(1, k)), k);
            check(CloudSleutel.bij(0, k), k);
        }
    }

    private static void watBijDeTelefoonHoortBlijftBijLoskoppelen() {
        for (String k : new String[]{"clouds.actief", "clouds.teller", "slot", "slot.na", "speler.zweef", "taal", "updates", "update.version", "fouten", "fouten.tot", "bio.data", "ai.model", "dienst.own.url",
                "invite.code", "agenda.backup", "takeout.wifi", "cloud.voorkeuze.uit"}) {
            check(k.equals(CloudSleutel.van(3, k)), k);
            check(!CloudSleutel.bij(0, k), k);
            check(!CloudSleutel.bij(3, k), k);
        }
    }
}
