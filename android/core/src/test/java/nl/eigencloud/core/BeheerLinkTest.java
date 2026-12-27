package nl.eigencloud.core;

/** Links naar een pagina in het beheer van een Dienst. */
public class BeheerLinkTest {
    public static void main(String[] args) {
        T.main("BeheerLinkTest", () -> {
            T.eq("klanten", BeheerLink.page("https://dienst.esape.nl/beheer#/klanten"), "met schuine streep");
            T.eq("klanten", BeheerLink.page("https://dienst.esape.nl/beheer#klanten"), "zonder schuine streep");
            T.eq("klant/ord_12", BeheerLink.page("https://x/beheer#/klant/ord_12"), "met een nummer");
            T.eq("klanten?q=vanes", BeheerLink.page("https://x/beheer#/klanten?q=vanes"), "met een zoekvraag");
            T.eq("", BeheerLink.page("https://x/beheer#/onbekend"), "onbekende pagina");
            T.eq("", BeheerLink.page("https://x/beheer#/klanten\"><script>"), "niets vreemds");
            T.eq("", BeheerLink.page("https://x/beheer"), "geen pagina");
            T.eq("https://x/beheer/#/aanbod", BeheerLink.url("https://x", "aanbod"), "adres met pagina");
            T.eq("https://x/beheer/", BeheerLink.url("https://x", ""), "adres zonder pagina");
        });
    }
}
