import type { LibraryFolder } from "@crewbot/contracts/ipc";
import { Button, ChevronRight, Folder } from "@crewbot/ui";
import type { AgentProfile } from "@crewbot/ui/data";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import { AgentAvatar } from "../agents/AgentAvatar";
import type { LibraryDropMark } from "./library-folder-drag";
import type { LibraryLocation } from "./library-folders-view";

interface LibraryPathHeadProps {
  place: LibraryLocation;
  /** The name of the place: "All files", the agent, or the folder. */
  title: string;
  /** Total files matching in the current view, shown after the crumb. */
  count?: number | undefined;
  /** The agent of the place, when the place is an agent or a folder. */
  agent: AgentProfile | undefined;
  /** The folders above the folder of the place, from the top level down. */
  parents: readonly LibraryFolder[];
  /** Drop highlight when dragging files onto a parent breadcrumb. */
  dropMark?: ((agentId: string, folderId: string | null) => LibraryDropMark | undefined) | undefined;
  onGo: (place: LibraryLocation) => void;
  /** The controls at the end of the row. */
  children?: JSX.Element;
}

/** The breadcrumb row of the Library when browsing folders. */
export function LibraryPathHead(props: LibraryPathHeadProps) {
  const { t, format } = useText();
  const parentAgent = () => (props.place.kind === "folder" ? props.agent : undefined);
  const headAgent = () => (props.place.kind === "agent" ? props.agent : undefined);
  return (
    <header class="library-path-head">
      <div class="library-path">
        <Show when={props.place.kind !== "all"}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="library-crumb"
            onClick={() => props.onGo({ kind: "all" })}
          >
            <span class="library-truncate">{t("files.c6.breadcrumbAll")}</span>
          </Button>
          <ChevronRight class="library-path-rule" aria-hidden="true" />
        </Show>
        <Show when={parentAgent()} keyed>
          {(agent) => (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="library-crumb"
                data-library-agent={agent.id}
                data-drop={props.dropMark?.(agent.id, null)}
                onClick={() => props.onGo({ kind: "agent", agentId: agent.id })}
              >
                <AgentAvatar agent={agent} class="library-path-avatar" />
                <span class="library-truncate" dir="auto">
                  {agent.name}
                </span>
              </Button>
              <ChevronRight class="library-path-rule" aria-hidden="true" />
            </>
          )}
        </Show>
        <For each={props.parents} keyed={(folder) => folder.id}>
          {(folder) => (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="library-crumb"
                data-library-agent={folder().agentId}
                data-library-folder={folder().id}
                data-drop={props.dropMark?.(folder().agentId, folder().id)}
                onClick={() => props.onGo({ kind: "folder", agentId: folder().agentId, folderId: folder().id })}
              >
                <span class="library-truncate" dir="auto">
                  {folder().name}
                </span>
              </Button>
              <ChevronRight class="library-path-rule" aria-hidden="true" />
            </>
          )}
        </For>
        <h2 class="library-path-current">
          <Show when={headAgent()} keyed>
            {(agent) => <AgentAvatar agent={agent} class="library-path-avatar" />}
          </Show>
          <Show when={props.place.kind === "folder"}>
            <Folder aria-hidden="true" />
          </Show>
          <span class="library-truncate" dir="auto">
            {props.title}
          </span>
          <Show when={props.count !== undefined}>
            <span class="library-path-count">
              {" · "}
              {t("files.c6.itemCount", { count: format.number(props.count ?? 0) })}
            </span>
          </Show>
        </h2>
      </div>
      <Show when={props.children}>
        <div class="library-path-tools">{props.children}</div>
      </Show>
    </header>
  );
}
