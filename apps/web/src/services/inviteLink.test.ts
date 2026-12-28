import { describe, expect, it } from "vitest";
import { joinHash } from "#/services/inviteLink.ts";

describe("joinHash", () => {
  it("finds the code in an invite link's path", () => {
    expect(joinHash("/join/jg-Ab_12")).toBe("/#/join/jg-Ab_12");
    expect(joinHash("/join/jg-Ab_12/")).toBe("/#/join/jg-Ab_12");
  });

  it("leaves every other path alone", () => {
    for (const path of ["/", "/join", "/join/", "/join/a/b", "/groups/join/a", "/join/a%20b"]) {
      expect(joinHash(path)).toBeNull();
    }
  });
});
