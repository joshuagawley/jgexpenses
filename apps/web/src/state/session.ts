import { Schema } from "effect";

/** The dev-auth user that new browsers start as. */
export const CURRENT_USER_ID = "0193b8a0-0000-7000-8000-000000000010";

export const UserProfile = Schema.Struct({
  userId: Schema.String,
  displayName: Schema.String,
  email: Schema.String,
  needsDisplayName: Schema.optional(Schema.Boolean),
});
export type UserProfile = typeof UserProfile.Type;

export const AuthState = Schema.Struct({
  mode: Schema.Literals(["oidc", "dev", "unauthenticated"]),
  oidcEnabled: Schema.Boolean,
  neonAuthEnabled: Schema.Boolean,
  allowDevAuth: Schema.Boolean,
  devUsers: Schema.Array(UserProfile),
});
export type AuthState = typeof AuthState.Type;
