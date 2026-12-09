/**
 * A joined server's sign-in page, on that host's browser and drawn here.
 *
 * The grant comes back on an address the host listens on, and only a browser on the host can reach
 * it. So the host opens the server's page in its own browser, and this client shows it as the live
 * view any host tab has: the user signs in there, the server sends the browser back to the host, and
 * the host keeps what it gets. Nothing comes back through this client, so the web client signs in
 * the same way the desktop does.
 *
 * The page runs in a session of its own on the host, so the sign-in leaves no cookies where agents
 * browse.
 */

import { Button, ShieldCheck, Text } from "@crewbot/ui";
import { createSignal } from "solid-js";
import { useText } from "../../text";
import BrowserLiveView, { type BrowserViewRuntime } from "../browser/BrowserLiveView";
import { WizardDialog } from "./IntegrationLayout";
import { McpConnectMark } from "./McpConnectShell";

/** The host tab with the sign-in page, and the way to watch it. */
export interface McpSignInPageSource {
  runtime: BrowserViewRuntime;
  tabId: string;
  /** Whether the host pastes and copies for a live view, so a password manager's copy works. */
  clipboard: boolean;
}

/** The page itself, at the shape of the host's frame. */
export function McpSignInPage(props: { page: McpSignInPageSource }) {
  const [shape, setShape] = createSignal("4 / 3");
  return (
    <div class="mcp-sign-in-page" style={{ "aspect-ratio": shape() }}>
      <BrowserLiveView
        runtime={props.page.runtime}
        tabId={props.page.tabId}
        active
        clipboard={props.page.clipboard}
        onFrameSize={(size) => setShape(`${size.width} / ${size.height}`)}
      />
    </div>
  );
}

/** The line under the page: where the sign-in stays. */
export function McpSignInPageNote(props: { hostName: string }) {
  const { t } = useText();
  return (
    <p class="mcp-connect-privacy mcp-sign-in-page-note">
      <ShieldCheck aria-hidden="true" />
      <Text as="span" tone="muted">
        {t("mcp.connect.keptOn", { host: props.hostName })}
      </Text>
    </p>
  );
}

export interface McpSignInPageDialogProps {
  /** The server the sign-in is for, as its row names it. */
  name: string;
  /** The icon of the server, when its listing has one. */
  iconUrl?: string | null | undefined;
  hostName: string;
  page: McpSignInPageSource;
  /**
   * Stops the sign-in. The dialog stays until the wait ends, and the caller removes it then, the
   * same as when the host took the grant.
   */
  onCancel: () => void;
}

/** The page in its own dialog, for the MCP list. It is there for as long as the sign-in waits. */
export function McpSignInPageDialog(props: McpSignInPageDialogProps) {
  const { t } = useText();
  const [cancelling, setCancelling] = createSignal(false);
  const cancel = () => {
    if (cancelling()) return;
    setCancelling(true);
    props.onCancel();
  };
  return (
    <WizardDialog
      open
      nested
      wide
      closeLabel={t("mcp.panel.cancelSignIn")}
      onClose={cancel}
      logo={<McpConnectMark iconUrl={props.iconUrl} />}
      title={t("mcp.panel.signInTo", { name: props.name })}
      description={t("mcp.signIn.pageDescription", { host: props.hostName })}
      footer={<CancelSignIn cancelling={cancelling()} onCancel={cancel} />}
    >
      <McpSignInPage page={props.page} />
      <McpSignInPageNote hostName={props.hostName} />
    </WizardDialog>
  );
}

/** The one button of a sign-in that waits: it stops the sign-in. */
function CancelSignIn(props: { cancelling: boolean; onCancel: () => void }) {
  const { t } = useText();
  return (
    <Button type="button" size="sm" variant="ghost" loading={props.cancelling} onClick={props.onCancel}>
      {t("mcp.panel.cancelSignIn")}
    </Button>
  );
}
