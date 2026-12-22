import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { SignInEvents, SignInView } from "#/components/SignInView.ts";

describe("SignInView", () => {
  it("validates email and 6-digit OTP code before emitting Neon Auth events", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const emailPlay = yield* HtmlPlay.make(SignInView, {
          neonAuthEnabled: true,
          pendingEmail: null,
          inviteCode: null,
          busy: false,
          error: null,
        });

        yield* emailPlay.click(HtmlLocator.role("button", { name: "Send sign-in code" }));
        yield* emailPlay.expect(Locator.text("Enter your email address.")).toExist();

        yield* emailPlay.type(HtmlLocator.label("Email address"), "joshua@example.com");
        yield* emailPlay.click(HtmlLocator.role("button", { name: "Send sign-in code" }));
        expect(emailPlay.root.emitted).toEqual([
          SignInEvents.SubmittedEmail({ email: "joshua@example.com" }),
        ]);

        const otpPlay = yield* HtmlPlay.make(SignInView, {
          neonAuthEnabled: true,
          pendingEmail: "joshua@example.com",
          inviteCode: "jg-abc123",
          busy: false,
          error: null,
        });

        yield* otpPlay.click(HtmlLocator.role("button", { name: "Verify and sign in" }));
        yield* otpPlay.expect(Locator.text("Enter the 6-digit code.")).toExist();

        yield* otpPlay.type(
          HtmlLocator.role("textbox", { name: /Verification code 1 of 6/ }),
          "123456",
        );
        yield* otpPlay.click(HtmlLocator.role("button", { name: "Verify and sign in" }));
        expect(otpPlay.root.emitted).toEqual([
          SignInEvents.SubmittedOtp({
            email: "joshua@example.com",
            otp: "123456",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});
