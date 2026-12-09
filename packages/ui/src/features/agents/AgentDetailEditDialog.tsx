import { Dialog, IconButton } from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { X } from "../../icons";
import { useText } from "../../text";

export interface AgentDetailEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  wide?: boolean;
  /** Views that already render `.settings-panel-header` (e.g. Instructions, Memories, Files, Routines) hide the outer header to avoid a double bar. */
  hideHeader?: boolean;
  children: JSX.Element;
}

export function AgentDetailEditDialog(props: AgentDetailEditDialogProps) {
  const { t } = useText();
  return (
    <Dialog.Root open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <Dialog.Portal>
        <Dialog.Overlay class="agent-detail-edit-overlay">
          <Dialog.Content
            as="section"
            class={`agent-detail-edit-dialog${props.wide ? " is-wide" : ""}${props.hideHeader ? " has-inner-header" : ""}`}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
            }}
          >
            <Dialog.Title class={props.hideHeader ? "sr-only" : "agent-detail-edit-title"}>{props.title}</Dialog.Title>
            <Show when={!props.hideHeader}>
              <header class="agent-detail-edit-header">
                <h2 class="agent-detail-edit-title">{props.title}</h2>
                <IconButton
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  label={t("common.close")}
                  onClick={() => props.onOpenChange(false)}
                >
                  <X aria-hidden="true" />
                </IconButton>
              </header>
            </Show>
            <div class="agent-detail-edit-body">{props.children}</div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
