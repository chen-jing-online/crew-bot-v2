import { BookOpen, Bug, CircleQuestionMark, DropdownMenu, Gift, MotionTooltip } from "@crewbot/ui";
import { createSignal, For, Show } from "solid-js";
import { useText } from "../../text";

/** One line of the What's new list: the headline of a release note and the date of its release. */
export interface HelpMenuNews {
  headline: string;
  /** `YYYY-MM-DD`, as the release notes write it. */
  date: string;
}

export interface HelpMenuProps {
  /** Newest first. The menu shows no What's new list while it is empty. */
  news: readonly HelpMenuNews[];
  /** The class of the button that opens the menu, so it matches the buttons around it. */
  triggerClass?: string;
  /** Called when the menu opens, so the caller can load the news. */
  onOpen?: () => void;
  onOpenWhatsNew: () => void;
  onOpenChangelog: () => void;
  onOpenGuides: () => void;
  onReportProblem?: () => void;
  /** Called when a downloaded update is ready to install on restart. */
  onRestartToUpdate?: (() => void) | undefined;
  /** The rail row: the icon stays in its slot and the word fades beside it. */
  rail?: boolean;
  /** The drawer is open, so the word shows and the tooltip stays closed. */
  expanded?: boolean | undefined;
}

/** A release date in local time. `new Date("YYYY-MM-DD")` reads UTC and can show the day before. */
function releaseDate(value: string): Date {
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** The Help menu: the newest release notes, the changelog, the guides, and bug reports. */
export function HelpMenu(props: HelpMenuProps) {
  const { t, format } = useText();
  const [open, setOpen] = createSignal(false);
  return (
    <DropdownMenu.Root
      placement="right-end"
      gutter={10}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) props.onOpen?.();
      }}
    >
      <MotionTooltip content={t("app.help.label")} suppressed={open() || Boolean(props.expanded)}>
        <DropdownMenu.Trigger
          class={
            props.rail ? `${props.triggerClass ?? "window-rail-button"} window-rail-row-button` : props.triggerClass
          }
          aria-label={t("app.help.label")}
        >
          <Show when={props.rail} fallback={<CircleQuestionMark aria-hidden="true" />}>
            <span class="window-rail-row-icon">
              <CircleQuestionMark aria-hidden="true" />
            </span>
            <span class="window-rail-row-label" hidden={!props.expanded}>
              {t("app.help.label")}
            </span>
          </Show>
        </DropdownMenu.Trigger>
      </MotionTooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="agent-context-menu help-menu" aria-label={t("app.help.label")}>
          <Show when={props.onRestartToUpdate}>
            {(restartToUpdate) => (
              <>
                <DropdownMenu.Item onSelect={() => restartToUpdate()()}>
                  <span>{t("app.help.restartToUpdate")}</span>
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
              </>
            )}
          </Show>
          <Show when={props.news.length > 0}>
            <div class="ui-menu-label" aria-hidden="true">
              {t("app.help.whatsNew")}
            </div>
            <For each={props.news}>
              {(item) => (
                <DropdownMenu.Item class="help-menu-news" onSelect={() => props.onOpenWhatsNew()}>
                  <span class="help-menu-news-headline" title={item.headline}>
                    {item.headline}
                  </span>
                  <span class="ui-menu-trailing">
                    {format.date(releaseDate(item.date), { month: "short", day: "numeric" })}
                  </span>
                </DropdownMenu.Item>
              )}
            </For>
          </Show>
          <DropdownMenu.Item onSelect={() => props.onOpenChangelog()}>
            <Gift class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("app.help.changelog")}</span>
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={() => props.onOpenGuides()}>
            <BookOpen class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("app.help.guides")}</span>
          </DropdownMenu.Item>
          <Show when={props.onReportProblem}>
            {(reportProblem) => (
              <DropdownMenu.Item onSelect={() => reportProblem()}>
                <Bug class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("app.help.reportProblem")}</span>
              </DropdownMenu.Item>
            )}
          </Show>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
