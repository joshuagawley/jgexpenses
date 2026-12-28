import { describe, expect, it } from "vitest";
import { joinHash, parseInviteCode } from "#/services/inviteLink.ts";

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

describe("parseInviteCode", () => {
  it("extracts a code from URLs, paths, hashes, and raw codes", () => {
    expect(parseInviteCode("jg-Ab_12")).toBe("jg-Ab_12");
    expect(parseInviteCode("  jg-Ab_12  ")).toBe("jg-Ab_12");
    expect(parseInviteCode("/join/jg-Ab_12")).toBe("jg-Ab_12");
    expect(parseInviteCode("/#/join/jg-Ab_12/")).toBe("jg-Ab_12");
    expect(parseInviteCode("https://example.com/join/jg-Ab_12?ref=share")).toBe("jg-Ab_12");
  });

  it("rejects empty or invalid input", () => {
    for (const input of ["", "   ", "not a code", "https://example.com/groups/123"]) {
      expect(parseInviteCode(input)).toBeNull();
    }
  });
});
