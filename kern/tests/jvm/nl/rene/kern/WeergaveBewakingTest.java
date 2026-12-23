package nl.rene.kern;

/** WeergaveBewaking (kern): wat er in de regel over een vastgelopen weergave staat; alleen vaste namen en plekken in de code. */
public class WeergaveBewakingTest {
    static int fails = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fails++; }
    static StackTraceElement e(String k, String m, int r) { return new StackTraceElement(k, m, k.substring(k.lastIndexOf('.') + 1) + ".java", r); }
    public static void main(String[] args) {
        check(", scherm bank".equals(WeergaveBewaking.scherm("bank")), "een gewone schermnaam");
        check(WeergaveBewaking.scherm(null).isEmpty() && WeergaveBewaking.scherm("").isEmpty() && WeergaveBewaking.scherm("Jan de Vries").isEmpty() && WeergaveBewaking.scherm("a\nb").isEmpty(), "iets anders komt er niet in");
        check(", brug onbekend".equals(WeergaveBewaking.brug(null)), "geen brugdraad gevonden: dat staat er");
        check(", scherm ai taalmodel-bezig".equals(WeergaveBewaking.scherm("ai taalmodel-bezig")), "een vast woord erbij");
        check(", brug vrij".equals(WeergaveBewaking.brug(new StackTraceElement[]{e("android.os.MessageQueue", "nativePollOnce", -2), e("android.os.Looper", "loop", 9)})), "de brug wacht op werk");
        String b = WeergaveBewaking.brug(new StackTraceElement[]{e("java.io.File", "exists", 1), e("nl.rene.tools.LocalAi", "state", 434), e("nl.rene.tools.AiBridge", "aiState", 40), e("nl.rene.kern.X", "a", 1), e("nl.rene.kern.X", "b", 2)});
        check(b.equals(", brug bezig: LocalAi.state:434 < AiBridge.aiState:40 < X.a:1"), "de brug is bezig: hooguit drie plekken in de eigen code");
        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
