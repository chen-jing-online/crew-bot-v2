import { readDevelopmentState } from "./development-secrets";

export function withoutDecryptionKeys(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => !key.startsWith("DOTENV_")));
}

export async function loadDevelopmentEnvironment(
  projectRoot: string,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const state = readDevelopmentState(projectRoot);
  return withoutDecryptionKeys({
    ...state.defaults,
    ...state.overrides,
    ...definedEnvironment(environment),
  });
}

function definedEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([, value]) => value !== undefined));
}

export function requireDevelopmentValues(environment: NodeJS.ProcessEnv, names: string[]): void {
  const missing = names.filter((name) => !environment[name]?.trim() || environment[name]?.startsWith("encrypted:"));
  if (missing.length) throw new Error(`Missing development settings: ${missing.join(", ")}.`);
}

const ACCOUNT_SETTINGS =
  /^(?:STRIPE_|BOAT_|HOSTED_SERVERS_|HOSTED_SERVER_TEMPLATE$|EMAIL_|SITE_REPORT_HASH_SECRET$|COMPANY_SIGN_IN_SECRET$|SKILLS_ADMIN_TOKEN$|APNS_|FCM_|GITHUB_APP_|GITHUB_WEBHOOK_SECRET$|SLACK_|DISCORD_|TELEGRAM_|REMOTE_TICKET_|REMOTE_AUTH_WEBHOOK_SECRET$|OPENPANEL_)/u;

export function developmentChildEnvironment(
  environment: NodeJS.ProcessEnv,
  service: "app" | "test-client",
): NodeJS.ProcessEnv {
  const child = withoutDecryptionKeys(environment);
  delete child.CREWBOT_DEV_SLACK_SIGNING_SECRET;
  for (const key of Object.keys(child)) {
    if (!ACCOUNT_SETTINGS.test(key)) continue;
    delete child[key];
  }
  if (service === "app" || service === "test-client") {
    delete child.REMOTE_SESSION_SECRET;
    delete child.TURN_SHARED_SECRET;
    delete child.REMOTE_METRICS_TOKEN;
  }
  return child;
}

export function developmentSettingsForService(
  _environment: NodeJS.ProcessEnv,
  _service: "app" | "test-client",
): NodeJS.ProcessEnv {
  return {};
}
