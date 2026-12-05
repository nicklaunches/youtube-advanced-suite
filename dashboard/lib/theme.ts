export type ThemeMode = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "plaudo-yt.theme";

/**
 * Runs in <head> before the first paint so a dark page never flashes light. The server hashes it into the page's
 * script-src, so keep it a constant string.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;
