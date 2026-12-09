import { AppLogo } from "@crewbot/brand";
import type { AppAppearance } from "@crewbot/contracts/app-appearance";
import type { PhoneRemoteDevicePersistence } from "@crewbot/contracts/ipc";
import {
  Badge,
  Button,
  Check,
  ChevronDown,
  DropdownMenu,
  Globe2,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { For, Match, Show, Switch } from "solid-js";
import type { PhoneChannelState } from "./phone-transport";

export interface PhoneStatusHostItem {
  readonly hostId: string;
  readonly hostName: string;
  readonly persistence?: PhoneRemoteDevicePersistence;
}

export interface PhoneStatusBarProps {
  hostName: string;
  activeHostId?: string;
  hosts?: readonly PhoneStatusHostItem[];
  isTemporary?: boolean;
  channelState: PhoneChannelState;
  appearance: AppAppearance;
  onSwitchHost?: (hostId: string) => void;
  onAddHost?: () => void;
  onReconnect: () => void;
  onToggleLanguage: () => void;
  onToggleAppearance: () => void;
  onUnpair: () => void;
}

export function PhoneStatusBar(props: PhoneStatusBarProps) {
  const { t } = useText();

  const statusLabel = () => {
    switch (props.channelState) {
      case "lan":
        return t("phonePwa.status.lan");
      case "relay":
        return t("phonePwa.status.relay");
      case "offline":
      case "revoked":
        return t("phonePwa.status.offline");
      default:
        return t("phonePwa.status.reconnecting");
    }
  };

  const isLight = () => props.appearance === "light";

  const hostItems = (): readonly PhoneStatusHostItem[] => {
    if (props.hosts && props.hosts.length > 0) return props.hosts;
    return [
      {
        hostId: props.activeHostId ?? "active",
        hostName: props.hostName,
        ...(props.isTemporary ? { persistence: "temporary" as const } : {}),
      },
    ];
  };

  return (
    <header class="phone-status-bar">
      <div class="phone-status-brand">
        <DropdownMenu.Root placement="bottom-start" gutter={6}>
          <DropdownMenu.Trigger
            as={Button}
            variant="ghost"
            size="sm"
            class="phone-status-host-trigger"
            aria-label={t("phonePwa.status.switchHostLabel")}
          >
            <AppLogo variant="production" size={20} class="phone-status-logo" />
            <span class="phone-status-host" title={props.hostName}>
              {props.hostName}
            </span>
            <Show when={props.isTemporary}>
              <Badge variant="warning-light" class="phone-status-temp-badge">
                {t("phonePwa.status.temporaryBadge")}
              </Badge>
            </Show>
            <ChevronDown class="phone-status-chevron" aria-hidden="true" />
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content class="phone-status-host-menu">
              <div class="phone-status-host-section-label">{t("phonePwa.status.hostsSection")}</div>
              <For each={hostItems()}>
                {(host) => {
                  const isActive = () =>
                    props.activeHostId ? host.hostId === props.activeHostId : host.hostName === props.hostName;
                  return (
                    <DropdownMenu.Item
                      class="phone-status-menu-item phone-status-host-item"
                      onSelect={() => {
                        if (!isActive()) props.onSwitchHost?.(host.hostId);
                      }}
                    >
                      <Monitor aria-hidden="true" />
                      <span class="phone-status-host-item-name">{host.hostName}</span>
                      <Show when={host.persistence === "temporary"}>
                        <Badge variant="warning-light" class="phone-status-temp-badge">
                          {t("phonePwa.status.temporaryBadge")}
                        </Badge>
                      </Show>
                      <Show when={isActive()}>
                        <Check class="phone-status-host-check" aria-hidden="true" />
                      </Show>
                    </DropdownMenu.Item>
                  );
                }}
              </For>
              <Show when={props.onAddHost}>
                <DropdownMenu.Separator />
                <DropdownMenu.Item class="phone-status-menu-item" onSelect={() => props.onAddHost?.()}>
                  <Plus aria-hidden="true" />
                  <span>{t("phonePwa.status.addHost")}</span>
                </DropdownMenu.Item>
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      <DropdownMenu.Root placement="bottom-end" gutter={6}>
        <DropdownMenu.Trigger
          as={Button}
          variant="ghost"
          size="sm"
          class="phone-status-trigger"
          data-channel={props.channelState}
          aria-label={t("phonePwa.status.menuLabel")}
        >
          <span class="phone-status-icon" aria-hidden="true">
            <Switch fallback={<RefreshCw class="phone-status-spin" />}>
              <Match when={props.channelState === "lan"}>
                <Wifi />
              </Match>
              <Match when={props.channelState === "relay"}>
                <ShieldCheck />
              </Match>
              <Match when={props.channelState === "offline" || props.channelState === "revoked"}>
                <WifiOff />
              </Match>
            </Switch>
          </span>
          <span class="phone-status-label">{statusLabel()}</span>
          <ChevronDown class="phone-status-chevron" aria-hidden="true" />
        </DropdownMenu.Trigger>

        <DropdownMenu.Portal>
          <DropdownMenu.Content class="phone-status-menu">
            <div class="phone-status-menu-meta">
              <span class="phone-status-menu-meta-label">{t("phonePwa.status.hostLabel")}</span>
              <div class="phone-status-menu-meta-row">
                <strong class="phone-status-menu-meta-host">{props.hostName}</strong>
                <Show when={props.isTemporary}>
                  <Badge variant="warning-light" class="phone-status-temp-badge">
                    {t("phonePwa.status.temporaryBadge")}
                  </Badge>
                </Show>
              </div>
            </div>
            <DropdownMenu.Separator />
            <DropdownMenu.Item class="phone-status-menu-item" onSelect={() => props.onReconnect()}>
              <RefreshCw aria-hidden="true" />
              <span>{t("phonePwa.status.reconnect")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item class="phone-status-menu-item" onSelect={() => props.onToggleLanguage()}>
              <Globe2 aria-hidden="true" />
              <span>{t("phonePwa.status.switchLanguage")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item class="phone-status-menu-item" onSelect={() => props.onToggleAppearance()}>
              {isLight() ? <Moon aria-hidden="true" /> : <Palette aria-hidden="true" />}
              <span>{isLight() ? t("phonePwa.status.themeDark") : t("phonePwa.status.themeLight")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              class="phone-status-menu-item phone-status-menu-item-danger"
              onSelect={() => props.onUnpair()}
            >
              <LogOut aria-hidden="true" />
              <span>{t("phonePwa.status.signOutRevoke")}</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </header>
  );
}
