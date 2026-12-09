import type { MachineMetric } from "@crewbot/contracts/ipc";
import { Button, IconButton, X } from "@crewbot/ui";
import { Show } from "solid-js";
import { useText } from "../../text";

export interface SidebarMachineCardProps {
  serverName: string;
  /** The metric that is furthest above its level. */
  metric: MachineMetric;
  /** Its use and its alert level, in whole percent. */
  percent: number;
  level: number;
  /** What is still free on the disk or in memory. Unused for CPU. */
  freeBytes: number | null;
  /** The owner or admin who gets the alert, when the sidebar knows the name. */
  recipientName: string | null;
  /** Far above the level: the card is elevated and has no close button. */
  critical: boolean;
  /** Opens Server settings › Storage. */
  onOpenDetails: () => void;
  /** Hides the card until another alert. */
  onDismiss: () => void;
}

/**
 * A machine metric alert card placed at the bottom of the expanded page drawer above the server row.
 */
export function SidebarMachineCard(props: SidebarMachineCardProps) {
  const { t, format } = useText();
  const percent = () => format.percent(props.percent / 100);
  const level = () => format.percent(props.level / 100);
  const title = () =>
    props.metric === "disk"
      ? t("sidebar.machine.diskTitle", { level: level() })
      : props.metric === "memory"
        ? t("sidebar.machine.memoryTitle", { level: level() })
        : t("sidebar.machine.cpuTitle", { level: level() });
  const body = () =>
    props.metric !== "cpu" && props.freeBytes !== null
      ? t("sidebar.machine.freeBody", { server: props.serverName, free: format.fileSize(props.freeBytes) })
      : t("sidebar.machine.cpuBody", { server: props.serverName, percent: percent() });
  return (
    <section
      class="sidebar-mobile-app sidebar-storage"
      data-level={props.critical ? "full" : "low"}
      aria-labelledby="sidebar-machine-title"
    >
      <div class="sidebar-alert-header">
        <strong id="sidebar-machine-title" title={title()}>
          {title()}
        </strong>
        <Show when={!props.critical}>
          <IconButton
            class="sidebar-mobile-app-dismiss"
            size="icon-xs"
            variant="ghost"
            label={t("sidebar.machine.dismiss")}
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
      <span class="sr-only">
        {t("sidebar.machine.meterLabel", { server: props.serverName })}
        <Show when={props.recipientName}>{(name) => ` ${t("sidebar.machine.alertTo", { name: name() })}`}</Show>
      </span>
      <Button type="button" variant="outline" size="sm" fullWidth onClick={() => props.onOpenDetails()}>
        {props.metric === "disk" ? t("sidebar.storage.freeUpSpace") : t("sidebar.machine.details")}
      </Button>
    </section>
  );
}
