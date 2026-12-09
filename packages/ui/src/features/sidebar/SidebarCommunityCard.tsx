import { Button, IconButton, X } from "@crewbot/ui";
import { useText } from "../../text";
import { XMark } from "../settings/brand-marks";

/** The community card at the bottom of the sidebar. */
export function SidebarCommunityCard(props: { onFollowX: () => void; onDismiss: () => void }) {
  const { t } = useText();
  return (
    <section class="sidebar-mobile-app" aria-labelledby="sidebar-community-title">
      <div class="sidebar-mobile-app-header">
        <XMark class="sidebar-mobile-app-icon" />
        <strong id="sidebar-community-title">{t("sidebar.community.title")}</strong>
        <IconButton
          class="sidebar-mobile-app-dismiss"
          size="icon-xs"
          variant="ghost"
          label={t("sidebar.community.dismiss")}
          data-cuelume-tap="close"
          onClick={() => props.onDismiss()}
        >
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <p class="sidebar-mobile-app-body">{t("sidebar.community.body")}</p>
      <div class="sidebar-community-actions">
        <Button type="button" variant="secondary" size="sm" onClick={() => props.onFollowX()}>
          <XMark class="sidebar-community-mark" />
          {t("sidebar.community.followX")}
        </Button>
      </div>
    </section>
  );
}
