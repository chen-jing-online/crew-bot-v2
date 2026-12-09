import { describe, expect, it } from "vitest";
import { applyBuiltSchoolAuthApiUrl } from "./school-auth-build";

describe("school auth build", () => {
  it("names the built account service when none is set", () => {
    const env: NodeJS.ProcessEnv = {};
    applyBuiltSchoolAuthApiUrl(env, "https://auth.example.test");
    expect(env.CREWBOT_AUTH_API_URL).toBe("https://auth.example.test");
  });

  it("keeps an address set when the app starts", () => {
    const env: NodeJS.ProcessEnv = { CREWBOT_AUTH_API_URL: "http://127.0.0.1:8787" };
    applyBuiltSchoolAuthApiUrl(env, "https://auth.example.test");
    expect(env.CREWBOT_AUTH_API_URL).toBe("http://127.0.0.1:8787");
  });

  it("leaves a build without one on the local account", () => {
    const env: NodeJS.ProcessEnv = {};
    applyBuiltSchoolAuthApiUrl(env, "");
    expect(env.CREWBOT_AUTH_API_URL).toBeUndefined();
  });
});
