import { Router } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlPlay } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Toaster, ToasterRelay, ToastProvider } from "@effect/ui-kit";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { LedgerCommandsLayer } from "#/commands/WorkspaceCommands.ts";
import { AppFeaturesLayer, GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import {
  DayRateQuery,
  GroupInvitesQuery,
  LedgerQueriesLayer,
  PreviewSplitwiseQuery,
  ReceiptPreviewQuery,
  RecurringExpensesQuery,
  ScheduledSettlementsQuery,
  WorkspacePollQuery,
} from "#/queries/ledgerQueries.ts";
import { AppRoute } from "#/routes.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import type { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

export const OTHER_USER = "0193b8a0-0000-7000-8000-000000000020";
export const THIRD_USER = "0193b8a0-0000-7000-8000-000000000030";
export const GROUP_TWINS = "0193b8a0-0000-7000-8000-000000000001";
export const GROUP_LISBON = "0193b8a0-0000-7000-8000-000000000099";

export const makeWorkspace = (overrides?: Partial<WorkspaceSnapshot>): WorkspaceSnapshot => ({
  currentUserId: CURRENT_USER_ID,
  currentUser: {
    userId: CURRENT_USER_ID,
    displayName: "Joshua Gawley",
    email: "self@joshuagawley.com",
  },
  auth: {
    mode: "dev",
    oidcEnabled: false,
    neonAuthEnabled: false,
    allowDevAuth: true,
    devUsers: [
      { userId: CURRENT_USER_ID, displayName: "Joshua Gawley", email: "self@joshuagawley.com" },
      { userId: OTHER_USER, displayName: "Nicholas Gawley", email: "nicholas@example.com" },
    ],
  },
  groups: [
    {
      groupId: GROUP_TWINS,
      name: "Twins",
      baseCurrency: "GBP",
      fxRates: { EUR: "0.855" },
      pendingCount: 0,
      lastSeq: 1,
      yourNetMinor: 87,
      yourSyncedNetMinor: 87,
      members: [
        {
          userId: CURRENT_USER_ID,
          name: "You",
          fullName: "Joshua Gawley",
          email: "self@joshuagawley.com",
          initials: "JG",
          isMe: true,
          netMinor: 87,
          breakdown: [
            {
              otherUserId: OTHER_USER,
              otherName: "Nicholas Gawley",
              direction: "credit",
              amountMinor: 87,
            },
          ],
        },
        {
          userId: OTHER_USER,
          name: "Nicholas Gawley",
          fullName: "Nicholas Gawley",
          email: "nicholas@example.com",
          initials: "NG",
          isMe: false,
          netMinor: -87,
          breakdown: [
            {
              otherUserId: CURRENT_USER_ID,
              otherName: "You",
              direction: "debt",
              amountMinor: 87,
            },
          ],
        },
      ],
      entries: [],
      failedItems: [],
    },
  ],
  bankInbox: [
    {
      id: "bank-1",
      isoDate: "2026-12-14T11:30:00Z",
      merchant: "Sainsbury's Local",
      bank: "Monzo",
      amountMinor: 1640,
      currency: "GBP",
    },
  ],
  totalPendingCount: 0,
  totalFailedCount: 0,
  unreadableGroupIds: [],
  ...overrides,
});

export const makeBaseQueriesLayer = () =>
  Layer.mergeAll(
    DayRateQuery.toLayer(() => Effect.succeed(null)),
    ReceiptPreviewQuery.toLayer(({ receiptId }) =>
      Effect.succeed({ receiptId, contentType: "text/plain", dataBase64: "" }),
    ),
    GroupInvitesQuery.toLayer(() => Effect.succeed([])),
    ScheduledSettlementsQuery.toLayer(() => Effect.succeed([])),
    RecurringExpensesQuery.toLayer(() => Effect.succeed([])),
    PreviewSplitwiseQuery.toLayer(() =>
      Effect.succeed({
        members: [],
        net_minor: [],
        expenses: 0,
        settlements: 0,
        no_effect: 0,
        already_recorded: 0,
      }),
    ),
    WorkspacePollQuery.toLayer(() => Effect.succeed(makeWorkspace())),
  );

export const makeBaseCommandsLayer = () => {
  const dummyHttp = HttpClient.make((req) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        req,
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    ),
  );
  const baseDeps = Layer.merge(
    Layer.succeed(HttpClient.HttpClient, dummyHttp),
    KeyValueStore.layerMemory,
  );
  return Layer.mergeAll(LedgerCommandsLayer, LedgerQueriesLayer).pipe(
    Layer.provide(ExpenseSync.layerWasm),
    Layer.provide(baseDeps),
    Layer.provideMerge(Toaster.layer),
    Layer.provideMerge(makeAtomRegistryLayer()),
  );
};

export const makeGroupLedgerTestShell = (name: string) =>
  Html.component({
    name,
    props: Schema.Struct({ route: AppRoute }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      ToastProvider(h, {
        props: { timeout: 6000 },
        view: () =>
          h.div.children(
            ToasterRelay(h, {}),
            GroupLedgerNoDeps(h, { key: "ledger", props: h.props }),
          ),
      }),
  });

export const runGroupLedgerPlay = <A, E, Out>(options: {
  name: string;
  route: typeof AppRoute.Type;
  url: string;
  commands: Layer.Layer<Out, E>;
  body: (
    play: HtmlPlay.HtmlPlay<null, never, never, { readonly route: typeof AppRoute.Type }>,
  ) => Effect.Effect<A, E>;
}) => {
  const TestShell = makeGroupLedgerTestShell(options.name);
  const fullLayer = Layer.mergeAll(
    AppFeaturesLayer.pipe(Layer.provide(options.commands)),
    options.commands,
  );
  return Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(TestShell, { route: options.route });
      return yield* options.body(play);
    }).pipe(
      Effect.scoped,
      Effect.provide(fullLayer),
      Effect.provide(TestHost.layer()),
      Effect.provide(Router.memory({ routes: AppRoute, url: options.url })),
    ) as Effect.Effect<A, E>,
  );
};
