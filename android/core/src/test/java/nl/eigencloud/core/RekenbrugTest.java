package nl.eigencloud.core;

/** Rekenen voor de gedeelde console-code geeft precies wat Node geeft (scripts/golden.ts), zodat de telefoon en de computer elkaars gegevens kunnen lezen. */
public class RekenbrugTest {
    public static void main(String[] args) {
        T.main("RekenbrugTest", () -> {
            for (Object o : Json.listAt(T.golden(), "reken")) {
                String wat = Json.str(o, "wat"), uit = Rekenbrug.reken(wat, Json.stringify(Json.path(o, "args")));
                T.eq(Json.str(o, "uit"), Json.parseObject(uit).get("uit"), wat + " " + Bytes.head(Json.stringify(Json.path(o, "args")), 80));
                if (!wat.equals("open")) continue;
                byte[] fout = Bytes.fromBase64(Json.str(o, "args", "data"));
                fout[fout.length - 1] ^= 1;
                Json.map(o, "args").put("data", Bytes.base64(fout));
                T.check(Rekenbrug.reken(wat, Json.stringify(Json.path(o, "args"))).startsWith("{\"fout\":"), "open: een veranderd bericht wordt geweigerd");
            }
            T.check(Rekenbrug.reken("iets", "{}").startsWith("{\"fout\":"), "onbekende bewerking");
            T.eq("fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640",
                    Bytes.hex(Scrypt.scrypt(Bytes.utf8("password"), Bytes.utf8("NaCl"), 1024, 8, 16, 64)), "voorbeeld uit RFC 7914");
        });
    }
}
