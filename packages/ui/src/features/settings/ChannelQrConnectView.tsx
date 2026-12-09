import type { ConnectorQrPlatform, ConnectorQrState, FeishuQrDomain } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Button,
  CopyButton,
  OctagonX,
  QrCode,
  SlidingTabs,
  Spinner,
  Text,
  TriangleAlert,
} from "@crewbot/ui";
import { For, Match, Show, Switch } from "solid-js";
import { useText } from "../../text";

/** Idle state when no local QR onboarding session is running. */
export const CONNECTOR_QR_IDLE: ConnectorQrState = {
  sessionId: null,
  platform: null,
  status: "idle",
  qrUrl: null,
  userCode: null,
  expiresAt: null,
  workspaceId: null,
  error: null,
};

/** The setup mode inside step 1 of a local IM connector dialog. */
export type ChannelConnectMode = "qr" | "manual";

/** Local desktop QR onboarding state and controls passed into a channel panel. */
export interface ChannelQrOnboarding {
  state: ConnectorQrState;
  onStart: (options?: { feishuDomain?: FeishuQrDomain }) => void;
  onCancel: () => void;
}

const PLATFORM_NAME_KEYS: Record<ConnectorQrPlatform, AppTextKey> = {
  dingtalk: "connector.dingtalk.title",
  feishu: "connector.feishu.title",
  wecom: "connector.wecom.title",
  qq: "connector.qq.title",
};

/** Top segmented switch between one-click QR setup and manual credential entry. */
export function ChannelConnectModeTabs(props: {
  mode: ChannelConnectMode;
  onChange: (mode: ChannelConnectMode) => void;
}) {
  const { t } = useText();
  return (
    <div class="channel-qr-mode-bar">
      <SlidingTabs.Root
        value={props.mode}
        onChange={(value) => {
          if (value === "qr" || value === "manual") props.onChange(value);
        }}
      >
        <SlidingTabs.List class="channel-qr-mode-tabs" aria-label={t("connector.qr.modeLabel")}>
          <SlidingTabs.Trigger value="qr">{t("connector.qr.modeQuick")}</SlidingTabs.Trigger>
          <SlidingTabs.Trigger value="manual">{t("connector.qr.modeManual")}</SlidingTabs.Trigger>
        </SlidingTabs.List>
      </SlidingTabs.Root>
    </div>
  );
}

/** Footer actions for the QR onboarding tab (Regenerate, plus Manual fallback on expired/failed). */
export function ChannelQrFooterActions(props: {
  status: ConnectorQrState["status"];
  onRegenerate: () => void;
  onSwitchManual: () => void;
}) {
  const { t } = useText();
  const isErrorState = () => props.status === "expired" || props.status === "failed";
  const busy = () => props.status === "starting" || props.status === "connecting" || props.status === "connected";
  return (
    <>
      <Show when={isErrorState()}>
        <Button type="button" size="sm" variant="outline" onClick={props.onSwitchManual}>
          {t("connector.qr.switchManual")}
        </Button>
      </Show>
      <Button
        type="button"
        size="sm"
        variant={isErrorState() ? "default" : "outline"}
        disabled={busy()}
        onClick={props.onRegenerate}
      >
        {t("connector.qr.regenerate")}
      </Button>
    </>
  );
}

/**
 * Reusable QR bot creation view for DingTalk, Feishu/Lark, WeCom and QQ.
 * Renders a 3-step horizontal guide, optional Feishu/Lark region switch, high-contrast white QR
 * frame (safe in dark mode), optional monospace user code + copy button, and live polling status.
 */
export function ChannelQrConnectView(props: {
  platform: ConnectorQrPlatform;
  state: ConnectorQrState;
  feishuDomain?: FeishuQrDomain | undefined;
  onFeishuDomainChange?: ((domain: FeishuQrDomain) => void) | undefined;
}) {
  const { t } = useText();
  const appName = () => {
    if (props.platform === "feishu" && props.feishuDomain === "lark") return "Lark";
    return t(PLATFORM_NAME_KEYS[props.platform]);
  };
  const steps = () => [
    t("connector.qr.stepOpen", { app: appName() }),
    t("connector.qr.stepScan"),
    t("connector.qr.stepConfirm"),
  ];
  const activeStep = () => {
    switch (props.state.status) {
      case "waiting":
        return 1;
      case "connecting":
      case "connected":
        return 2;
      default:
        return 0;
    }
  };
  const stepState = (index: number) => {
    const current = activeStep();
    if (index < current) return "done";
    if (index === current) return "current";
    return "next";
  };

  return (
    <div class="channel-qr-view">
      <ol class="channel-qr-steps" aria-label={t("connector.qr.stepsLabel")}>
        <For each={steps()}>
          {(label, index) => (
            <li class="channel-qr-step" data-state={stepState(index())}>
              <span class="channel-qr-step-index" aria-hidden="true">
                {index() + 1}
              </span>
              <span class="channel-qr-step-label">{label}</span>
            </li>
          )}
        </For>
      </ol>

      <Show when={props.platform === "feishu" && props.onFeishuDomainChange}>
        {(onChange) => (
          <div class="channel-qr-domain-bar">
            <SlidingTabs.Root
              value={props.feishuDomain ?? "feishu"}
              onChange={(value) => {
                if (value === "feishu" || value === "lark") onChange()(value);
              }}
            >
              <SlidingTabs.List class="channel-qr-domain-tabs" aria-label={t("connector.qr.feishuDomainLabel")}>
                <SlidingTabs.Trigger
                  value="feishu"
                  disabled={props.state.status === "connecting" || props.state.status === "connected"}
                >
                  {t("connector.qr.feishuChina")}
                </SlidingTabs.Trigger>
                <SlidingTabs.Trigger
                  value="lark"
                  disabled={props.state.status === "connecting" || props.state.status === "connected"}
                >
                  {t("connector.qr.feishuGlobal")}
                </SlidingTabs.Trigger>
              </SlidingTabs.List>
            </SlidingTabs.Root>
          </div>
        )}
      </Show>

      <Switch>
        <Match when={props.state.status === "waiting" && props.state.qrUrl}>
          {(qrUrl) => (
            <div class="channel-qr-stage">
              <div class="channel-qr-card">
                <QrCode value={qrUrl()} size={196} label={t("connector.qr.qrLabel", { app: appName() })} />
              </div>
              <Text class="channel-qr-hint" variant="body-sm" tone="secondary">
                {t("connector.qr.scanHint", { app: appName() })}
              </Text>
              <Show when={props.state.userCode}>
                {(code) => (
                  <div class="channel-qr-user-code">
                    <Text as="span" variant="caption" tone="muted">
                      {t("connector.qr.userCodeLabel")}
                    </Text>
                    <output class="channel-qr-code-value">{code()}</output>
                    <CopyButton
                      value={code()}
                      label={t("connector.qr.copyCode")}
                      copiedLabel={t("common.copied")}
                      variant="outline"
                    />
                  </div>
                )}
              </Show>
              <div class="channel-waiting" aria-live="polite">
                <Spinner size="sm" />
                <Text variant="caption" tone="muted">
                  {t("connector.qr.waiting")}
                </Text>
              </div>
            </div>
          )}
        </Match>
        <Match when={props.state.status === "connecting" || props.state.status === "connected"}>
          <div class="channel-qr-placeholder" aria-live="polite">
            <Spinner size="md" />
            <Text variant="body-sm" tone="muted">
              {t("connector.qr.connecting")}
            </Text>
          </div>
        </Match>
        <Match when={props.state.status === "expired"}>
          <Alert tone="warning" role="status">
            <AlertIcon>
              <TriangleAlert />
            </AlertIcon>
            <AlertContent>
              <AlertTitle>{t("connector.qr.expiredTitle")}</AlertTitle>
              <AlertDescription>{t("connector.qr.expiredDescription")}</AlertDescription>
            </AlertContent>
          </Alert>
        </Match>
        <Match when={props.state.status === "failed"}>
          <Alert tone="danger" role="alert">
            <AlertIcon>
              <OctagonX />
            </AlertIcon>
            <AlertContent>
              <AlertTitle>{t("connector.qr.failedTitle")}</AlertTitle>
              <AlertDescription>{props.state.error || t("connector.qr.failedFallback")}</AlertDescription>
            </AlertContent>
          </Alert>
        </Match>
        <Match when={true}>
          <div class="channel-qr-placeholder" aria-live="polite">
            <Spinner size="md" />
            <Text variant="body-sm" tone="muted">
              {t("connector.qr.starting")}
            </Text>
          </div>
        </Match>
      </Switch>
    </div>
  );
}
