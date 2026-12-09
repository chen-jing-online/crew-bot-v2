import { CREWBOT_RELAY_SUBPROTOCOL } from "@crewbot/phone-e2e";

export const PHONE_RELAY_SUBPROTOCOL = CREWBOT_RELAY_SUBPROTOCOL;
export {
  DEFAULT_PAIR_LOOKUP_RATE_LIMIT_PER_MIN,
  PAIR_LOOKUP_RATE_WINDOW_MS,
  type PairLookupEntry,
  PairLookupRegistry,
  type PairLookupRegistryOptions,
  RELAY_PAIR_LOOKUP_PATH,
} from "./pair-lookup";
export {
  DEFAULT_RELAY_PUSH_HEARTBEAT_MS,
  RELAY_PUSH_RING_MAX_AGE_MS,
  RELAY_PUSH_RING_MAX_EVENTS,
  RELAY_PUSH_STREAM_PATH,
  type RelayNotifyTokenEntry,
  type RelayPushEnvelope,
  type RelayPushKind,
  RelayPushStreamHub,
  type RelayPushStreamHubOptions,
} from "./push-stream";
export {
  createPhoneRelayServer,
  PHONE_RELAY_SERVICE_NAME,
  PHONE_RELAY_VERSION,
  type PhoneRelayServer,
  type PhoneRelayServerOptions,
  type PhoneRelayStats,
} from "./relay-server";
export {
  cacheControlForWebClientAsset,
  serveStaticWebClient,
  WEB_CLIENT_CSP,
  WEB_CLIENT_SECURITY_HEADERS,
} from "./static-host";
