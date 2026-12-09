import { buttonVariants, Check, ChevronRight, DropdownMenu, Ellipsis } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createSignal, For, Show } from "solid-js";
import { BrowserShortcutHint } from "./BrowserTabIcon";
import { type BrowserFullViewProps, browserTabStoppable } from "./browser-full-view-types";
import { useBrowserPageCover } from "./browser-page-cover";
import {
  BROWSER_SEARCH_ENGINE_IDS,
  BROWSER_SEARCH_ENGINES,
  browserNewTabUrl,
  browserSearchEngine,
  isBrowserSearchEngineId,
  isSearchEngineHomeUrl,
  setBrowserSearchEngine,
} from "./browser-suggestions";

/** The actions of the view in one menu: a new tab, reopen, search engine, Picture in Picture, local sign-in, hide. */
export function BrowserPageMenu(props: { view: BrowserFullViewProps; narrow: boolean; onNewTab: () => void }) {
  const { t } = useText();
  const tab = () => props.view.activeTab;
  const [open, setOpen] = createSignal(false);
  useBrowserPageCover(open);

  const handleSelectEngine = (value: string) => {
    if (!isBrowserSearchEngineId(value)) return;
    const previous = browserSearchEngine();
    if (value === previous) return;
    setBrowserSearchEngine(value);
    const current = tab();
    if (current && isSearchEngineHomeUrl(current.url, previous)) {
      props.view.onOpenAddress(browserNewTabUrl(value), current.id);
    }
  };

  return (
    <DropdownMenu.Root placement="bottom-end" gutter={4} onOpenChange={setOpen}>
      <DropdownMenu.Trigger
        class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        aria-label={t("browser.pageActions")}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content>
          <Show when={props.narrow}>
            <DropdownMenu.Item
              disabled={!tab() || tab()?.canGoForward === false}
              onSelect={() => {
                const current = tab();
                if (current) props.view.onNavigate(current.id, "forward");
              }}
            >
              {t("browser.goForward")}
              <BrowserShortcutHint view={props.view} name="forward" />
            </DropdownMenu.Item>
            <Show
              when={browserTabStoppable(tab())}
              fallback={
                <DropdownMenu.Item
                  disabled={!tab()?.url}
                  onSelect={() => {
                    const current = tab();
                    if (current) props.view.onReload(current.id);
                  }}
                >
                  {t("browser.reload")}
                  <BrowserShortcutHint view={props.view} name="reload" />
                </DropdownMenu.Item>
              }
            >
              <DropdownMenu.Item
                onSelect={() => {
                  const current = tab();
                  if (current) props.view.onStop(current.id);
                }}
              >
                {t("browser.stopLoading")}
              </DropdownMenu.Item>
            </Show>
            <DropdownMenu.Separator />
          </Show>
          <DropdownMenu.Item onSelect={props.onNewTab}>
            {t("browser.newTab")}
            <BrowserShortcutHint view={props.view} name="newTab" />
          </DropdownMenu.Item>
          <DropdownMenu.Item disabled={!props.view.canReopen} onSelect={props.view.onReopenTab}>
            {t("browser.tab.reopenClosed")}
            <BrowserShortcutHint view={props.view} name="reopen" />
          </DropdownMenu.Item>
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger>
              <span>{t("browser.searchEngine.menu")}</span>
              <span class="ui-menu-trailing" aria-hidden="true">
                {t(BROWSER_SEARCH_ENGINES[browserSearchEngine()].labelKey)}
              </span>
              <ChevronRight aria-hidden="true" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent class="ui-action-menu" aria-label={t("browser.searchEngine.menu")}>
                <DropdownMenu.RadioGroup value={browserSearchEngine()} onChange={handleSelectEngine}>
                  <For each={BROWSER_SEARCH_ENGINE_IDS}>
                    {(id) => (
                      <DropdownMenu.RadioItem value={id} closeOnSelect>
                        <span class="ui-menu-check" data-checked={browserSearchEngine() === id ? "" : undefined}>
                          <Show when={browserSearchEngine() === id}>
                            <Check aria-hidden="true" />
                          </Show>
                        </span>
                        <span>{t(BROWSER_SEARCH_ENGINES[id].labelKey)}</span>
                      </DropdownMenu.RadioItem>
                    )}
                  </For>
                </DropdownMenu.RadioGroup>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          <Show when={props.view.canEnterPip !== false}>
            <DropdownMenu.Item disabled={!tab()} onSelect={props.view.onEnterPip}>
              {t("browser.pip.open")}
            </DropdownMenu.Item>
          </Show>
          <Show when={props.view.onSignInLocally}>
            {(signIn) => (
              <DropdownMenu.Item
                disabled={!tab()}
                onSelect={() => {
                  const current = tab();
                  if (current) signIn()(current.id);
                }}
              >
                {t("browser.signIn.local")}
              </DropdownMenu.Item>
            )}
          </Show>
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={props.view.onBack}>{t("browser.hide")}</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
