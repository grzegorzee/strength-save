import { createRoot } from "react-dom/client";
import "./fonts.css";
import App from "./App.tsx";
import "./index.css";
import "./styles/ios.css";
import "./styles/android.css";
import { setupNativeUI } from "./lib/native-setup";
import { configurePurchases } from "./lib/purchases";
import { initKeyboardInset } from "./lib/keyboard-inset";
import { installFirestoreCrashGuard } from "./lib/firestore-crash-guard";
import { installResumeRepaint } from "./lib/resume-repaint";
import { markStartup } from "./lib/startup-performance";
import { applyStoredAccent } from "./lib/accent-theme";
import { applyStoredAppTheme, getActiveNativeChrome } from "./lib/app-theme";
import { installSystemTextZoom } from "./lib/system-text-zoom";
import { LANGUAGES, loadLocale, resolveInitialLanguage } from "./i18n";

// Motyw i kolor przewodni z localStorage PRZED pierwszym renderem (bez mrugnięcia).
// Motyw pierwszy: akcent przelicza się pod jego powierzchnię.
applyStoredAppTheme();
applyStoredAccent();
installFirestoreCrashGuard(() => window.location.reload());
installResumeRepaint();
installSystemTextZoom();
void setupNativeUI(getActiveNativeChrome());
initKeyboardInset();
void configurePurchases();

// Słownik aktywnego języka przed pierwszym renderem (drugi język doładowuje
// się dopiero przy zmianie). Błąd pobrania nie może zostawić pustego ekranu:
// próbujemy drugiego języka, a w ostateczności renderujemy mimo wszystko.
const loadStartLocale = async (): Promise<void> => {
  const initial = resolveInitialLanguage();
  try {
    await loadLocale(initial);
  } catch {
    await Promise.all(LANGUAGES.filter(({ code }) => code !== initial).map(({ code }) => loadLocale(code).catch(() => undefined)));
  }
};

void loadStartLocale().then(() => {
  createRoot(document.getElementById("root")!).render(<App />);
  requestAnimationFrame(() => markStartup('root-painted'));
});
// X29 WP-F: hide splasha przeniesiony do useEffect w App.tsx — render() w React 18
// jest asynchroniczny, więc wywołanie tutaj mogło zgasić splash przed pierwszą
// klatką Reacta (czarna szczelina na starcie).
