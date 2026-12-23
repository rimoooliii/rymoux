import { createRoot } from "react-dom/client";
// Copying rendered formulas yields their TeX source ($…$ / $$…$$) instead of glyph-by-glyph text.
import "katex/contrib/copy-tex";
import { App } from "./App.js";
import { RenderReplay } from "./dev/RenderReplay.js";
import { TypographyPreview } from "./dev/Typography.js";
import { applyLanguage } from "./language.js";
import { applyPreferences } from "./preferences.js";
import "./styles.css";
import "../system/page.css";
applyPreferences();
applyLanguage();
window.addEventListener("languagechange", applyLanguage);
const Page = location.pathname === "/dev/render" ? RenderReplay
  : location.pathname === "/dev/typography" ? TypographyPreview : App;
createRoot(document.getElementById("root")!).render(<Page />);
