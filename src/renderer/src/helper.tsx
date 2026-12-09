import { installPointerFocusGuard } from "@crewbot/ui/pointer-focus";
import { render } from "@solidjs/web";
import { syncAppearance } from "./appearance-choice";
import { BrowserDockSurface } from "./features/browser/BrowserDockSurface";
import { ComputerUseHighlightSurface } from "./features/computer-use/ComputerUseHighlightSurface";
import { ComputerUsePermissionHelp, permissionFromQuery } from "./features/computer-use/ComputerUsePermissionHelp";
import { I18nProvider } from "./i18n-context";
import { syncLogoColor } from "./logo-color";
import "./styles.css";

// The helper windows have an entry of their own, so they do not load `App`. There is one Dynamic
// Island window for each display, and with `App` each one used twice the memory. The browser dock
// overlay is a view of the main window, not a window, but it has no `App` either.
const root = document.getElementById("root");

if (!root) {
  throw new Error("Renderer root element was not found.");
}

installPointerFocusGuard();

const query = new URLSearchParams(window.location.search);
const surface = query.get("surface");
// The surface styles size the page by this attribute. A `:has()` rule on the page root would restyle the
// whole page on each change, and the main window loads the same styles.
if (surface) document.documentElement.dataset.surface = surface;
syncAppearance({ sweep: false });
syncLogoColor();
render(() => {
  if (surface === "browser-dock")
    return (
      <I18nProvider waitForLanguage>
        <BrowserDockSurface />
      </I18nProvider>
    );
  if (surface === "computer-use-highlight")
    return (
      <I18nProvider waitForLanguage>
        <ComputerUseHighlightSurface />
      </I18nProvider>
    );
  if (surface === "computer-use-permission-help")
    return (
      <I18nProvider waitForLanguage>
        <ComputerUsePermissionHelp permission={permissionFromQuery(window.location.search)} />
      </I18nProvider>
    );
  throw new Error(`Unknown helper surface: ${String(surface)}.`);
}, root);
