import { Button, CircleAlert, ErrorReference } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { useSetup } from "./onboarding-context";

/**
 * Shown in place of first-run setup when the saved setup could not be read. A configured user
 * retries; "Set up again" opens first-run setup with no saved state.
 */
export function SetupReadError() {
  const { t } = useText();
  const setup = useSetup();
  return (
    <main class="account-login-screen">
      <div class="account-login-shell account-login-shell-centered">
        <section
          class="account-login account-login-unavailable"
          aria-labelledby="setup-read-error-title"
          aria-describedby="setup-read-error-description"
        >
          <CircleAlert size={32} class="account-login-unavailable-icon" aria-hidden="true" />
          <h1 id="setup-read-error-title" class="account-login-unavailable-title">
            {t("onboarding.readFailed.title")}
          </h1>
          <p id="setup-read-error-description" class="account-login-unavailable-description">
            {t("onboarding.readFailed.description")}
          </p>
          <Button
            variant="default"
            type="button"
            class="account-login-retry-btn"
            loading={setup.setupReadRetrying()}
            loadingLabel={t("common.loading")}
            onClick={() => void setup.retrySetupRead()}
          >
            {t("common.retry")}
          </Button>
          <div class="setup-read-error-actions">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              disabled={setup.setupReadRetrying()}
              onClick={setup.setUpAgain}
            >
              {t("onboarding.readFailed.setUpAgain")}
            </Button>
          </div>
          <ErrorReference reference={setup.setupReadReference()} />
        </section>
      </div>
    </main>
  );
}
