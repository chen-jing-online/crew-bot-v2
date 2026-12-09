import { createSignal } from "solid-js";
import { createSimpleContext } from "../../simple-context";

const ServerSwitch = createSimpleContext({
  name: "Server switch",
  init: () => {
    const [browserVisibilitySuspended, setBrowserVisibilitySuspended] = createSignal(false);
    const [pendingAgentSelection, setPendingAgentSelection] = createSignal<string | null>(null);
    const [pendingChannelSelection, setPendingChannelSelection] = createSignal<string | null>(null);
    const [previousServerId, setPreviousServerId] = createSignal<string | null>(null);
    return {
      browserVisibilitySuspended,
      setBrowserVisibilitySuspended,
      pendingAgentSelection,
      setPendingAgentSelection,
      pendingChannelSelection,
      setPendingChannelSelection,
      previousServerId,
      setPreviousServerId,
    };
  },
});

export const ServerSwitchProvider = ServerSwitch.provider;
export const useServerSwitch = ServerSwitch.use;
