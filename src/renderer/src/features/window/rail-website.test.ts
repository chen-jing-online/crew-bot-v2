import { describe, expect, it } from "vitest";
import { railLogoHref } from "./rail-website";

describe("rail website link", () => {
  it("omits the crew bot website in personal local mode", () => {
    expect(railLogoHref("/")).toBeUndefined();
    expect(railLogoHref("https://crewbot.invalid")).toBeUndefined();
    expect(railLogoHref(undefined)).toBeUndefined();
  });
});
