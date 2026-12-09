import { resolveLocale, translateFor } from "@crewbot/i18n";
import { installPointerFocusGuard } from "@crewbot/ui/pointer-focus";
import { render } from "@solidjs/web";
import "../web-client/web-client.css";
import "./phone-pwa.css";
import { loadSavedLanguage } from "../web-client/web-language-preference";
import { PhonePwaApp } from "./PhonePwaApp";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Mobile PWA root element was not found.");
}

installPointerFocusGuard();

const initialLocale = resolveLocale("system", typeof navigator === "undefined" ? "en" : navigator.language);
document.title = translateFor(initialLocale)("phonePwa.title");

void loadSavedLanguage()
  .catch(() => undefined)
  .finally(() => {
    render(() => <PhonePwaApp />, root);
  });
