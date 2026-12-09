import type {
  CentralAuthState,
  CentralAuthUser,
  CompanySignInSettings,
  CrewBotDesktopApi,
} from "@crewbot/contracts/ipc";
import { clone, type Listener, type MockRuntime } from "./mock-support";

export interface MockAuthOptions {
  authState?: CentralAuthState;
}

/** The crew bot account: its sign-in state and the sessions signed in to it. */
export function createMockAuth(options: MockAuthOptions, { emit }: MockRuntime) {
  const defaultAuthState: CentralAuthState = {
    status: "signed_in",
    user: {
      id: "user-1",
      email: "person@example.com",
      name: "Norbert",
      avatarUrl: null,
    },
  };
  let authState = clone<CentralAuthState>(options.authState ?? defaultAuthState);
  let companySignIn: CompanySignInSettings = {
    redirectUri: "https://api.crewbot.invalid/v1/auth/company/callback",
    scimUrl: "https://api.crewbot.invalid/scim/v2",
    domainRecord: { name: "_crewbot", value: "crewbot-domain=preview" },
    domainCheck: false,
    connection: null,
  };
  const authListeners = new Set<Listener<CentralAuthState>>();
  function emitAuthState(state: CentralAuthState): void {
    authState = clone(state);
    emit(authListeners, state);
  }

  const auth: CrewBotDesktopApi["auth"] = {
    getState: async () => clone(authState),
    retry: async () => clone(authState),
    requestEmailCode: async (email) => {
      authState = {
        status: "code_sent",
        challengeId: "mock-challenge",
        email,
        expiresAt: Date.now() + 600_000,
        resendAvailableAt: Date.now() + 60_000,
        developmentCode: "2345-6789",
      };
      return clone(authState);
    },
    verifyEmailCode: async () => {
      const email = authState.status === "code_sent" ? authState.email : "person@example.com";
      const user: CentralAuthUser = {
        id: "user-1",
        email,
        name: "Norbert",
        avatarUrl: null,
      };
      authState = { status: "signed_in", user };
      return clone(authState);
    },
    requestBetaEmailCode: async ({ email }) => {
      authState = {
        status: "code_sent",
        challengeId: "mock-challenge",
        email,
        expiresAt: Date.now() + 600_000,
        resendAvailableAt: Date.now() + 60_000,
        developmentCode: "234567",
      };
      return clone(authState);
    },
    requestPasswordCode: async () => ({
      challengeId: "mock-password-challenge",
      expiresAt: Date.now() + 600_000,
      resendAt: Date.now() + 60_000,
      developmentCode: "2345-6789",
    }),
    signInWithPassword: async ({ email }) => {
      authState = {
        status: "signed_in",
        user: { id: "user-1", email, name: "Norbert", avatarUrl: null, hasPassword: true },
      };
      return clone(authState);
    },
    setPassword: async () => {
      if (authState.status === "signed_in") {
        authState = { ...authState, user: { ...authState.user, hasPassword: true } };
        emitAuthState(authState);
      }
    },
    resetPassword: async ({ email }) => {
      authState = { status: "signed_in", user: { id: "user-1", email, name: "Norbert", avatarUrl: null } };
      return clone(authState);
    },
    updateName: async (name) => {
      if (authState.status !== "signed_in") return clone(authState);
      authState = { ...authState, user: { ...authState.user, name } };
      emitAuthState(authState);
      return clone(authState);
    },
    updateAvatar: async (image) => {
      if (authState.status !== "signed_in") return clone(authState);
      const avatarUrl = image
        ? `data:${image.mimeType};base64,${btoa(Array.from(image.bytes, (byte) => String.fromCharCode(byte)).join(""))}`
        : null;
      authState = { ...authState, user: { ...authState.user, avatarUrl } };
      emitAuthState(authState);
      return clone(authState);
    },
    updateChatColor: async (chatColor) => {
      if (authState.status !== "signed_in") return clone(authState);
      authState = { ...authState, user: { ...authState.user, chatColor } };
      emitAuthState(authState);
      return clone(authState);
    },
    logout: async () => {
      authState = { status: "signed_out" };
      emitAuthState(authState);
      return clone(authState);
    },
    openCompanySignIn: async () => clone(authState),
    getCompanySignIn: async () => clone(companySignIn),
    testCompanySignIn: async (input) => {
      companySignIn = {
        ...companySignIn,
        connection: {
          issuer: input.issuer,
          clientId: input.clientId,
          domains: input.domains,
          enabled: companySignIn.connection?.enabled ?? false,
          testedAt: Date.now(),
          scimTokenCreatedAt: companySignIn.connection?.scimTokenCreatedAt ?? null,
        },
      };
      return { email: `admin@${input.domains[0] ?? "example.com"}` };
    },
    cancelCompanySignInTest: async () => undefined,
    setCompanySignInEnabled: async ({ enabled }) => {
      if (companySignIn.connection) {
        companySignIn = { ...companySignIn, connection: { ...companySignIn.connection, enabled } };
      }
      return clone(companySignIn);
    },
    removeCompanySignIn: async () => {
      companySignIn = { ...companySignIn, connection: null };
      return clone(companySignIn);
    },
    createCompanySignInScimToken: async () => {
      const createdAt = Date.now();
      if (companySignIn.connection) {
        companySignIn = {
          ...companySignIn,
          connection: { ...companySignIn.connection, scimTokenCreatedAt: createdAt },
        };
      }
      return { token: `obscim_${crypto.randomUUID().replaceAll("-", "")}`, createdAt };
    },
    revokeCompanySignInScimToken: async () => {
      if (companySignIn.connection) {
        companySignIn = { ...companySignIn, connection: { ...companySignIn.connection, scimTokenCreatedAt: null } };
      }
      return clone(companySignIn);
    },
    onEvent: (listener) => {
      authListeners.add(listener);
      return () => authListeners.delete(listener);
    },
  };

  return {
    auth,
    emitAuthState,
    dispose: () => authListeners.clear(),
  };
}
