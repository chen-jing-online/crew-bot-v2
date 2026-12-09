import { Button, IconButton, X } from "@crewbot/ui";
import { Show } from "solid-js";
import { useText } from "../../text";

/** "low": the disk is almost full. "full": a write can fail at any time. */
export type SidebarStorageLevel = "low" | "full";

export interface SidebarStorageCardProps {
  level: SidebarStorageLevel;
  serverName: string;
  freeBytes: number;
  totalBytes: number;
  onFreeUpSpace: () => void;
  /** Hides the card until the level is "full". At "full" the card has no close button. */
  onDismiss: () => void;
}

/**
 * The disk alert card at the bottom of the expanded page drawer above the server row.
 */
export function SidebarStorageCard(props: SidebarStorageCardProps) {
  const { t, format } = useText();
  const full = () => props.level === "full";
  const usedBytes = () => Math.max(0, props.totalBytes - props.freeBytes);
  const bodyParams = () => ({
    used: format.fileSize(usedBytes()),
    total: format.fileSize(props.totalBytes),
    server: props.serverName,
  });
  const title = () => (full() ? t("sidebar.storage.fullTitle") : t("sidebar.storage.lowTitle"));
  const body = () => (full() ? t("sidebar.storage.fullBody", bodyParams()) : t("sidebar.storage.body", bodyParams()));
  return (
    <section
      class="sidebar-mobile-app sidebar-storage"
      data-level={props.level}
      aria-labelledby="sidebar-storage-title"
    >
      <div class="sidebar-alert-header">
        <strong id="sidebar-storage-title" title={title()}>
          {title()}
        </strong>
        <Show when={!full()}>
          <IconButton
            class="sidebar-mobile-app-dismiss"
            size="icon-xs"
            variant="ghost"
            label={t("sidebar.storage.dismiss")}
            data-cuelume-tap="close"
            onClick={() => props.onDismiss()}
          >
            <X aria-hidden="true" />
          </IconButton>
        </Show>
      </div>
      <p class="sidebar-mobile-app-body sidebar-alert-one-line" title={body()}>
        {body()}
      </p>
      <Button type="button" variant="outline" size="sm" fullWidth onClick={() => props.onFreeUpSpace()}>
        {t("sidebar.storage.freeUpSpace")}
      </Button>
    </section>
  );
}
