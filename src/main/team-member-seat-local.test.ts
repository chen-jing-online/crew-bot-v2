import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_TEAM_MEMBER_LIMIT } from "@crewbot/contracts/input-limits";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { TeamStore } from "./team-store";

const PASSWORD = "local-member-seat";

async function configuredHost(activeMemberLimit?: number): Promise<{ store: TeamStore; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "crewbot-seats-"));
  const store = new TeamStore(
    join(dir, "team.json"),
    null,
    activeMemberLimit === undefined ? undefined : { activeMemberLimit },
  );
  await Effect.runPromise(store.initialize());
  await Effect.runPromise(store.configure("Personal", "owner", PASSWORD));
  return { store, dir };
}

async function accept(store: TeamStore, token: string, username: string): Promise<void> {
  await Effect.runPromise(store.acceptInvite(token, username, PASSWORD));
}

async function refusal(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

describe("team member seats", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("keeps the no-plan seat when no limit is passed", async () => {
    const { store, dir } = await configuredHost();
    dirs.push(dir);
    const invite = await Effect.runPromise(store.createInvite("member", undefined, { permanent: true }));
    await accept(store, invite.token, "one");
    await accept(store, invite.token, "two");
    expect(store.listMembers()).toHaveLength(DEFAULT_TEAM_MEMBER_LIMIT);
    const message = await refusal(accept(store, invite.token, "three"));
    expect(message).toContain(`up to ${DEFAULT_TEAM_MEMBER_LIMIT} members`);
    expect(store.listMembers()).toHaveLength(DEFAULT_TEAM_MEMBER_LIMIT);
  });

  it("uses the seat limit passed to the store", async () => {
    const limit = DEFAULT_TEAM_MEMBER_LIMIT + 1;
    const { store, dir } = await configuredHost(limit);
    dirs.push(dir);
    const invite = await Effect.runPromise(store.createInvite("member", undefined, { permanent: true }));
    await accept(store, invite.token, "one");
    await accept(store, invite.token, "two");
    await accept(store, invite.token, "three");
    expect(store.listMembers()).toHaveLength(limit);
    const message = await refusal(accept(store, invite.token, "four"));
    expect(message).toContain(`up to ${limit} members`);
    expect(store.listMembers()).toHaveLength(limit);
  });
});
