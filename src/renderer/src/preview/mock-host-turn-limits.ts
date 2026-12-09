import {
  type HostAdminDesktopApi,
  type HostTurnLimits,
  type HostTurnLimitsInput,
  parseHostTurnLimitsInput,
} from "@crewbot/contracts/ipc";

/** Preview has one host, so every server shares these limits. The automatic total is a server's 8. */
export function createMockHostTurnLimits(): Pick<HostAdminDesktopApi, "getTurnLimits" | "setTurnLimits"> {
  let limits: HostTurnLimitsInput = { turnLimit: null };
  const snapshot = (): HostTurnLimits => ({
    ...limits,
    automaticTurnLimit: 8,
  });
  return {
    getTurnLimits: async () => snapshot(),
    setTurnLimits: async (input) => {
      limits = parseHostTurnLimitsInput(input);
      return snapshot();
    },
  };
}
