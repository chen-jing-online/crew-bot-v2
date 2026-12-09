import { LIBRARY_FOLDER_LIMITS, type LibraryFolder } from "@crewbot/contracts/ipc";
import {
  Button,
  buttonVariants,
  DropdownMenu,
  Ellipsis,
  Folder,
  FolderPlus,
  Input,
  Pencil,
  Plus,
  Trash2,
} from "@crewbot/ui";
import type { AgentProfile } from "@crewbot/ui/data";
import { useText } from "@crewbot/ui/text";
import { createSignal, For, Show, untrack } from "solid-js";
import { AgentAvatar } from "../agents/AgentAvatar";
import { fileCountLabel } from "./files-view";
import type { LibraryDropMark } from "./library-folder-drag";
import { canHoldFolder } from "./library-folders-view";

export interface LibraryFolderCardGroup {
  key: string;
  agent: AgentProfile;
  folders: readonly LibraryFolder[];
}

export interface LibraryFolderCardsProps {
  groups: readonly LibraryFolderCardGroup[];
  /** Show each assistant's heading when browsing all files. */
  showGroupHeaders: boolean;
  /** All folders of the server, for nesting-depth validation. */
  allFolders: readonly LibraryFolder[];
  /** Total files in the folder and its subfolders. */
  fileCount: (folderId: string) => number;
  /** The folder currently showing its inline name input. */
  renaming: string | null;
  /** Drop highlight state from `createLibraryFolderDrag`. */
  dropMark: (agentId: string, folderId: string | null) => LibraryDropMark | undefined;
  canCreate: boolean;
  canOrganize: (agentId: string) => boolean;
  onOpen: (folder: LibraryFolder) => void;
  onNewFolder: (agentId: string, parentId?: string) => void;
  onRename: (folderId: string) => void;
  onCommitName: (folderId: string, name: string) => void;
  onCancelName: (folderId: string) => void;
  onDelete: (folder: LibraryFolder) => void;
}

/** Inline folder name input on a card. Enter or blur saves; Escape cancels. */
function FolderCardNameField(props: { name: string; onCommit: (name: string) => void; onCancel: () => void }) {
  const { t } = useText();
  const [name, setName] = createSignal(untrack(() => props.name));
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    if (save) props.onCommit(name());
    else props.onCancel();
  };
  return (
    <Input
      size="sm"
      class="library-folder-card-input"
      aria-label={t("files.folder.name")}
      maxlength={LIBRARY_FOLDER_LIMITS.name}
      value={name()}
      onValueChange={setName}
      ref={(element) =>
        requestAnimationFrame(() => {
          element.focus();
          element.select();
        })
      }
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish(true);
        else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }
      }}
    />
  );
}

/**
 * Folder cards rendered at the top of the file area. Grouped by assistant when browsing all files,
 * or flat for the active assistant / parent folder. Each card carries `data-library-agent` and
 * `data-library-folder` so `library-folder-drag.ts` drops files straight into it.
 */
export function LibraryFolderCards(props: LibraryFolderCardsProps) {
  const { t } = useText();

  return (
    <section class="library-folders-section" aria-label={t("files.library.title")}>
      <For each={props.groups} keyed={(group) => group.key}>
        {(group) => (
          <div class="library-folder-group">
            <Show when={props.showGroupHeaders}>
              <div class="library-folder-group-head">
                <AgentAvatar agent={group().agent} motion="idle" class="library-folder-group-avatar" />
                <span class="library-folder-group-name library-truncate" dir="auto">
                  {group().agent.name}
                </span>
                <Show when={props.canCreate && props.canOrganize(group().agent.id)}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    class="library-folder-group-add"
                    aria-label={t("files.folder.newIn", { name: group().agent.name })}
                    title={t("files.folder.new")}
                    onClick={() => props.onNewFolder(group().agent.id)}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </Show>
              </div>
            </Show>
            <ul class="library-folder-grid" aria-label={t("files.folder.listOf", { name: group().agent.name })}>
              <For each={group().folders} keyed={(folder) => folder.id}>
                {(folder) => (
                  <li
                    class="library-folder-card"
                    data-library-agent={folder().agentId}
                    data-library-folder={folder().id}
                    data-drop={props.dropMark(folder().agentId, folder().id)}
                  >
                    <Show
                      when={props.renaming === folder().id}
                      fallback={
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            class="library-folder-card-main"
                            onClick={() => props.onOpen(folder())}
                          >
                            <span class="library-folder-card-icon-box" aria-hidden="true">
                              <Folder class="library-folder-card-icon" />
                            </span>
                            <span class="library-folder-card-copy">
                              <span class="library-folder-card-name library-truncate" dir="auto">
                                {folder().name}
                              </span>
                              <span class="library-folder-card-count">
                                {fileCountLabel(props.fileCount(folder().id), t)}
                              </span>
                            </span>
                          </Button>
                          <Show when={props.canOrganize(folder().agentId)}>
                            <DropdownMenu.Root modal={false} placement="bottom-end" gutter={4}>
                              <DropdownMenu.Trigger
                                class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} library-folder-card-action`}
                                aria-label={t("files.action.moreActions", { name: folder().name })}
                              >
                                <Ellipsis aria-hidden="true" />
                              </DropdownMenu.Trigger>
                              <DropdownMenu.Portal>
                                <DropdownMenu.Content>
                                  <Show when={props.canCreate && canHoldFolder(props.allFolders, folder().id)}>
                                    <DropdownMenu.Item
                                      onSelectAfterClose={() => props.onNewFolder(folder().agentId, folder().id)}
                                    >
                                      <FolderPlus aria-hidden="true" />
                                      {t("files.folder.new")}
                                    </DropdownMenu.Item>
                                  </Show>
                                  <DropdownMenu.Item onSelectAfterClose={() => props.onRename(folder().id)}>
                                    <Pencil aria-hidden="true" />
                                    {t("common.rename")}
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Separator />
                                  <DropdownMenu.Item
                                    class="ui-action-menu-danger"
                                    onSelectAfterClose={() => props.onDelete(folder())}
                                  >
                                    <Trash2 aria-hidden="true" />
                                    {t("files.folder.delete")}
                                  </DropdownMenu.Item>
                                </DropdownMenu.Content>
                              </DropdownMenu.Portal>
                            </DropdownMenu.Root>
                          </Show>
                        </>
                      }
                    >
                      <div class="library-folder-card-edit">
                        <span class="library-folder-card-icon-box" aria-hidden="true">
                          <Folder class="library-folder-card-icon" />
                        </span>
                        <FolderCardNameField
                          name={folder().name}
                          onCommit={(name) => props.onCommitName(folder().id, name)}
                          onCancel={() => props.onCancelName(folder().id)}
                        />
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </div>
        )}
      </For>
    </section>
  );
}
