import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { ExpenseSummary, ExpenseSync, SyncSnapshot } from "../services/ExpenseSync.ts";

export const GroupLedgerMessage = UiSchema.TaggedEnum({
  UpdatedDescription: { value: Schema.String },
  UpdatedAmount: { value: Schema.String },
  SelectedCurrency: { currency: Schema.String },
  SubmittedExpenseForm: {},
  ClickedSync: {},
  SucceededLoadSnapshot: { snapshot: SyncSnapshot },
  FailedLoadSnapshot: { reason: Schema.String },
  SucceededRecordExpense: { snapshot: SyncSnapshot },
  FailedRecordExpense: { reason: Schema.String },
  SucceededSyncGroup: { snapshot: SyncSnapshot },
  FailedSyncGroup: { reason: Schema.String },
});

export class LoadSnapshot extends Command.Service<LoadSnapshot>()("ledger/LoadSnapshot", {
  success: GroupLedgerMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return () =>
        sync.loadSnapshot.pipe(
          Effect.match({
            onSuccess: (snapshot) => GroupLedgerMessage.SucceededLoadSnapshot({ snapshot }),
            onFailure: (err) => GroupLedgerMessage.FailedLoadSnapshot({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class RecordOfflineExpense extends Command.Service<RecordOfflineExpense>()(
  "ledger/RecordOfflineExpense",
  {
    args: {
      description: Schema.String,
      amountMinor: Schema.Number,
      currency: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.recordExpense(args).pipe(
          Effect.match({
            onSuccess: (snapshot) => GroupLedgerMessage.SucceededRecordExpense({ snapshot }),
            onFailure: (err) => GroupLedgerMessage.FailedRecordExpense({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class SyncGroup extends Command.Service<SyncGroup>()("ledger/SyncGroup", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return () =>
        sync.syncNow.pipe(
          Effect.match({
            onSuccess: (snapshot) => GroupLedgerMessage.SucceededSyncGroup({ snapshot }),
            onFailure: (err) => GroupLedgerMessage.FailedSyncGroup({ reason: err.reason }),
          }),
        );
    }),
  );
}

const formatMinor = (minor: number, currency: string): string =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);

const GroupLedgerDef = Html.component({
  name: "GroupLedger",
  props: Schema.Struct({ groupName: Schema.String }),
  model: Schema.Struct({
    description: Schema.String,
    amountInput: Schema.String,
    currency: Schema.String,
    pendingCount: Schema.Number,
    lastSeq: Schema.Number,
    expenses: Schema.Array(ExpenseSummary),
    error: Schema.NullOr(Schema.String),
  }),
  message: GroupLedgerMessage,
});

export const GroupLedgerNoDeps = GroupLedgerDef.make({
  init: ($) =>
    $.set({
      description: "",
      amountInput: "",
      currency: "GBP",
      pendingCount: 0,
      lastSeq: 0,
      expenses: [],
      error: null,
    }).run(LoadSnapshot.make()),
  update: {
    UpdatedDescription: ($, { value }) => $.evolve({ description: value, error: null }),
    UpdatedAmount: ($, { value }) => $.evolve({ amountInput: value, error: null }),
    SelectedCurrency: ($, { currency }) => $.evolve({ currency, error: null }),
    SubmittedExpenseForm: ($) => {
      const description = $.model.description.trim();
      const parsed = Number.parseFloat($.model.amountInput);
      if (description.length === 0 || !Number.isFinite(parsed) || parsed <= 0) {
        return $.evolve({
          error: "Enter a description and a positive amount.",
        });
      }
      const amountMinor = Math.round(parsed * 100);
      return $.evolve({ description: "", amountInput: "", error: null }).run(
        RecordOfflineExpense.make({
          description,
          amountMinor,
          currency: $.model.currency,
        }),
      );
    },
    ClickedSync: ($) => $.evolve({ error: null }).run(SyncGroup.make()),
    SucceededLoadSnapshot: ($, { snapshot }) =>
      $.evolve({
        pendingCount: snapshot.pendingCount,
        lastSeq: snapshot.lastSeq,
        expenses: snapshot.expenses,
      }),
    FailedLoadSnapshot: ($, { reason }) => $.evolve({ error: reason }),
    SucceededRecordExpense: ($, { snapshot }) =>
      $.evolve({
        pendingCount: snapshot.pendingCount,
        lastSeq: snapshot.lastSeq,
        expenses: snapshot.expenses,
      }),
    FailedRecordExpense: ($, { reason }) => $.evolve({ error: reason }),
    SucceededSyncGroup: ($, { snapshot }) =>
      $.evolve({
        pendingCount: snapshot.pendingCount,
        lastSeq: snapshot.lastSeq,
        expenses: snapshot.expenses,
      }),
    FailedSyncGroup: ($, { reason }) => $.evolve({ error: reason }),
  },
  view: (h, model) =>
    h.main.class("mx-auto max-w-2xl px-6 py-10 space-y-8").children(
      h.header.class("flex items-center justify-between border-b border-slate-800 pb-4").children(
        h.div.children(
          h.h1.class("text-2xl font-semibold tracking-tight").children(h.props.groupName),
          h.p
            .class("text-sm text-slate-400")
            .children(`Offline-first WASM ledger · seq #${model.lastSeq}`),
        ),
        h.button
          .attr("type", "button")
          .class(
            "rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50",
          )
          .disabled(h.isRunning(SyncGroup))
          .on("click", GroupLedgerMessage.ClickedSync())
          .children(
            h.isRunning(SyncGroup)
              ? "Syncing…"
              : model.pendingCount > 0
                ? `Sync (${model.pendingCount} offline)`
                : "Synced",
          ),
      ),
      h.form
        .class("grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5")
        .on("submit", GroupLedgerMessage.SubmittedExpenseForm())
        .children(
          h.h2.class("text-sm font-medium text-slate-300").children("Add Shared Expense"),
          h.div.class("flex flex-col gap-3 sm:flex-row").children(
            h.input
              .attrs({
                type: "text",
                placeholder: "Tesco Express, Eurostar coffee…",
              })
              .class("flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm")
              .value(model.description)
              .on("input", ({ value }) => GroupLedgerMessage.UpdatedDescription({ value })),
            h.input
              .attrs({
                type: "number",
                step: "0.01",
                min: "0.01",
                placeholder: "12.50",
              })
              .class("w-28 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm")
              .value(model.amountInput)
              .on("input", ({ value }) => GroupLedgerMessage.UpdatedAmount({ value })),
            h.select
              .class("rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm")
              .value(model.currency)
              .on("change", ({ value }) => GroupLedgerMessage.SelectedCurrency({ currency: value }))
              .children(
                h.option.attr("value", "GBP").children("GBP"),
                h.option.attr("value", "EUR").children("EUR"),
              ),
            h.button
              .attr("type", "submit")
              .class(
                "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500",
              )
              .children("Add"),
          ),
          model.error !== null &&
            h.p.attr("role", "alert").class("text-sm text-rose-400").children(model.error),
        ),
      h.section
        .class("space-y-3")
        .children(
          h.h2
            .class("text-sm font-medium uppercase tracking-wider text-slate-400")
            .children("Group Expenses"),
          model.expenses.length === 0
            ? h.p
                .class(
                  "rounded-xl border border-dashed border-slate-800 p-6 text-sm text-slate-500",
                )
                .children("No expenses yet. Try logging one offline—it queues in Rust WASM.")
            : h.ul
                .class("divide-y divide-slate-800 rounded-xl border border-slate-800")
                .children(
                  ...model.expenses.map((expense) =>
                    h.li
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.span.class("font-medium text-slate-100").children(expense.description),
                        h.span
                          .class("font-mono text-slate-300")
                          .children(
                            expense.currency === "GBP"
                              ? formatMinor(expense.amountMinor, "GBP")
                              : `${formatMinor(expense.amountMinor, expense.currency)} (${formatMinor(expense.baseAmountMinor, "GBP")})`,
                          ),
                      ),
                  ),
                ),
        ),
    ),
});

const LedgerCommandsLayer = Layer.mergeAll(
  LoadSnapshot.layer,
  RecordOfflineExpense.layer,
  SyncGroup.layer,
).pipe(Layer.provide(ExpenseSync.layerWasm));

export const GroupLedger = GroupLedgerNoDeps.pipe(Component.provide(LedgerCommandsLayer));
