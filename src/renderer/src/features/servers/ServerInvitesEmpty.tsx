/**
 * Quiet static empty state for the pending team invitations section when no invites exist.
 */

import type { TeamInviteSummary } from "@crewbot/contracts/ipc";
import { Button, Heading, UserPlus } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";

export function ServerInvitesEmpty(props: {
  samples: readonly TeamInviteSummary[];
  /** Kept in props signature for caller compatibility. */
  row: (invite: TeamInviteSummary) => JSX.Element;
  disabled: boolean;
  onInvite: () => void;
}) {
  const { t } = useText();
  const inviteHeadline = () => t("server.invite.emptyTitle", { word: t("server.invite.emptyWord") });

  return (
    <div class="server-invites-empty">
      <div class="server-invites-empty-pitch">
        <UserPlus class="server-invites-empty-icon" aria-hidden="true" />
        <Heading as="h4" size="lg" class="server-invites-empty-title">
          <span class="server-invites-empty-quiet">{t("server.invite.noPending")}</span>
          <span>{inviteHeadline()}</span>
        </Heading>
        <Button
          type="button"
          variant="default"
          size="sm"
          class="server-invites-empty-action"
          disabled={props.disabled}
          onClick={() => props.onInvite()}
        >
          {t("server.invite.title")}
        </Button>
      </div>
    </div>
  );
}
