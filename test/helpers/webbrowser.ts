/** De browser en het hok voor proeven met webtaken: het hok wordt hier gebouwd, de browser is die van Playwright (of EIGEN_BROWSER). Geeft null als het op deze computer niet kan. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function maakHok(map: string): { hok: string; browser: string } | null {
  if (process.platform !== "linux") return null;
  const bron = path.resolve(import.meta.dirname, "../../hulp/hok.c"), hok = path.join(map, "hok"), browser = process.env.EIGEN_BROWSER ?? zoek();
  if (!browser) return null;
  execFileSync("gcc", ["-O2", "-Wall", "-Wextra", "-Werror", `-DPROEF_LEZEN="${path.dirname(browser)}"`, "-o", hok, bron], { stdio: "pipe" }); return { hok, browser };
}
function zoek(): string | null {
  for (const top of [process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(process.env.HOME ?? "", ".cache/ms-playwright")]) if (top && fs.existsSync(top))
    for (const d of fs.readdirSync(top).filter((x) => x.startsWith("chromium_headless_shell")).sort().reverse()) for (const f of ["chrome-headless-shell.real", "chrome-headless-shell"]) { const p = path.join(top, d, "chrome-headless-shell-linux64", f); if (fs.existsSync(p)) return p; }
  return null;
}
