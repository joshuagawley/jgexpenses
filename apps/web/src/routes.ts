import { Route, Router } from "@effect/ui";
import { Schema } from "effect";

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Groups: Route.make("/groups"),
  Group: Route.make("/groups/:groupId", {
    params: { groupId: Schema.String },
  }),
  Join: Route.make("/join/:code", {
    params: { code: Schema.String },
  }),
  All: Route.make("/all"),
  Inbox: Route.make("/inbox"),
  Settings: Route.make("/settings"),
  NotFound: Route.make("/*"),
});

export type AppRoute = typeof AppRoute.Type;

export const AppNavigation = Router.navigable(AppRoute);
