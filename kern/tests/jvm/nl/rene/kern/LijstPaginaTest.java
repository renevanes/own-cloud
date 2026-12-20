package nl.rene.kern;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Pagina's in de vensters van Java: grootte uit de interface-instellingen, klemmen, delen en de knoppen van de balk. */
public class LijstPaginaTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] a) {
        check(LijstPagina.grootteUit("{\"rt.lijstPagina\":\"20\"}") == 20, "gekozen grootte");
        check(LijstPagina.grootteUit("{\"rt.lijstPagina\":\"10\",\"rt.x\":\"1\"}") == 10, "tussen andere instellingen");
        check(LijstPagina.grootteUit("{\"rt.lijstPagina\":\"100\"}") == 15, "geen keuze = standaard");
        check(LijstPagina.grootteUit("{\"rt.lijstPagina\":\"abc\"}") == 15, "onleesbaar = standaard");
        check(LijstPagina.grootteUit("") == 15 && LijstPagina.grootteUit(null) == 15 && LijstPagina.grootteUit("{") == 15, "leeg = standaard");

        check(LijstPagina.paginas(0, 15) == 1 && LijstPagina.paginas(15, 15) == 1 && LijstPagina.paginas(16, 15) == 2, "aantal pagina's");
        check(LijstPagina.klem(5, 31, 15) == 2 && LijstPagina.klem(-1, 31, 15) == 0 && LijstPagina.klem(1, 0, 15) == 0, "klemmen");

        List<Integer> l = new ArrayList<>();
        for (int i = 0; i < 34; i++) l.add(i);
        check(LijstPagina.deel(l, 0, 15).equals(l.subList(0, 15)), "eerste pagina");
        check(LijstPagina.deel(l, 2, 15).equals(Arrays.asList(30, 31, 32, 33)), "laatste pagina korter");
        check(LijstPagina.deel(l, 9, 15).isEmpty(), "buiten de lijst leeg");
        List<Integer> d = LijstPagina.deel(l, 1, 15);
        d.clear();
        check(l.size() == 34, "een eigen kopie");

        check(LijstPagina.knoppen(0, 1).equals(Arrays.asList(0)), "één pagina");
        check(LijstPagina.knoppen(0, 3).equals(Arrays.asList(0, 1, 2)), "drie pagina's");
        check(LijstPagina.knoppen(0, 9).equals(Arrays.asList(0, 1, -1, 8)), "begin");
        check(LijstPagina.knoppen(4, 9).equals(Arrays.asList(0, -1, 3, 4, 5, -1, 8)), "midden");
        check(LijstPagina.knoppen(8, 9).equals(Arrays.asList(0, -1, 7, 8)), "eind");
        check(LijstPagina.knoppen(4, 9, 0).equals(Arrays.asList(0, -1, 4, -1, 8)), "smal: alleen de huidige");
        check(LijstPagina.knoppen(0, 120, 0).equals(Arrays.asList(0, -1, 119)), "smal, veel pagina's");
        check(LijstPagina.knoppen(60, 120).size() == 7, "breed: hooguit 7 knoppen, ook bij 120 pagina's");
        System.out.println("✓ LijstPaginaTest");
    }
}
