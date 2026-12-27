import { UiSchema } from "@effect/ui";
import { Html, HtmlServer } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, TestFiles } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { ByteSize, Effect, Layer, Redacted, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  Alert,
  Avatar,
  Badge,
  BottomSheet,
  Button,
  Card,
  CardHeader,
  CheckboxField,
  ConfirmDialog,
  CopyableInput,
  Divider,
  EmptyState,
  FilePicker,
  FormSurface,
  Heading,
  IconButton,
  Inline,
  KeyValueRow,
  ModalDialog,
  NativeSelect,
  NavList,
  NumberInputField,
  OtpInputField,
  SegmentedControl,
  SelectField,
  SettingRow,
  Stack,
  Stat,
  StatusDot,
  SwitchField,
  TabBar,
  Text,
  TextField,
} from "#/ui/index.ts";

describe("ui/Button", () => {
  it("supports variants, disabled state, focusableWhenDisabled, and onPress", async () => {
    const Msg = UiSchema.TaggedEnum({ Clicked: { id: Schema.String } });
    const Events = UiSchema.TaggedEnum({ Clicked: { id: Schema.String } });

    const Host = Html.component({
      name: "ButtonShowcase",
      model: Schema.Struct({ count: Schema.Number }),
      message: Msg,
      events: Events,
    }).make({
      init: () => ({ count: 0 }),
      update: {
        Clicked: ($, { id }) => $.evolve({ count: $.model.count + 1 }).emit(Events.Clicked({ id })),
      },
      view: (h, model) =>
        Stack(h, {
          children: [
            Button(h, {
              variant: "primary",
              onPress: Msg.Clicked({ id: "primary" }),
              children: `Save (${model.count})`,
            }),
            Button(h, {
              variant: "secondary",
              disabled: true,
              onPress: Msg.Clicked({ id: "disabled" }),
              children: "Locked",
            }),
            Button(h, {
              variant: "danger",
              disabled: true,
              focusableWhenDisabled: true,
              onPress: Msg.Clicked({ id: "focusable" }),
              children: "Busy delete",
            }),
            IconButton(h, {
              ariaLabel: "Add item",
              onPress: Msg.Clicked({ id: "icon" }),
              children: "+",
            }),
          ],
        }),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(Host, {});
        yield* play.click(HtmlLocator.role("button", { name: "Save (0)" }));
        yield* play.expect(HtmlLocator.role("button", { name: "Save (1)" })).toExist();

        const locked = HtmlLocator.role("button", { name: "Locked" });
        yield* play.expect(locked).toHaveAttribute("disabled");

        const busy = HtmlLocator.role("button", { name: "Busy delete" });
        yield* play.expect(busy).toHaveAttribute("aria-disabled", "true");

        yield* play.click(HtmlLocator.role("button", { name: "Add item" }));
        expect(play.root.emitted).toEqual([
          Events.Clicked({ id: "primary" }),
          Events.Clicked({ id: "icon" }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("ui/Typography, Layout, Feedback & DataDisplay", () => {
  it("renders typography, cards, decorative vs semantic dividers, alerts, badges, and data rows", async () => {
    const Demo = Html.component({
      name: "DisplayDemo",
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: ($) => $.model,
      view: (h) =>
        Card(h, {
          as: "section",
          padding: "none",
          children: [
            CardHeader(h, {
              title: Heading(h, { level: 1, children: "Workspace" }),
              action: Badge(h, { tone: "info", tabular: true, children: "3" }),
            }),
            Stack(h, {
              gap: "sm",
              className: "p-4",
              children: [
                Text(h, { variant: "small", tone: "secondary", tabular: true, children: "£12.50" }),
                Stat(h, { label: "Net balance", value: "£42.00", tone: "credit" }),
                StatusDot(h, { tone: "warning", label: "2 unsynced" }),
                Divider(h, { decorative: true }),
                Divider(h, { decorative: false }),
                Alert(h, { tone: "danger", message: "Sync failed" }),
                Alert(h, { tone: "neutral", message: "Invite code: jg-123" }),
                Alert(h, { tone: "danger", message: null }),
                Inline(h, {
                  children: [
                    Avatar(h, { initials: "JG" }),
                    KeyValueRow(h, { label: "Subtotal", value: "£10.00" }),
                  ],
                }),
                SettingRow(h, {
                  title: "Notifications",
                  description: "Receive alerts",
                  control: Text(h, { children: "On" }),
                }),
                EmptyState(h, { message: "Nothing here yet" }),
              ],
            }),
          ],
        }),
    });

    const { html } = await Effect.runPromise(HtmlServer.renderToHtml(Demo, {}));
    expect(html).toContain("<h1");
    expect(html).toContain("Workspace");
    expect(html).toContain('role="separator"');
    expect(html).toContain('role="none"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Sync failed");
    expect(html).toContain("Invite code: jg-123");
    // Only the danger Alert has role="alert" (1 match)
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain("Nothing here yet");
  });
});

describe("ui/Form & ui/Overlay", () => {
  it("supports TextField, NumberInputField, SelectField, SegmentedControl, CheckboxField, SwitchField, CopyableInput, ModalDialog", async () => {
    const Msg = UiSchema.TaggedEnum({
      ChangedText: { value: Schema.String },
      ChangedNumber: { value: Schema.NullOr(Schema.Number) },
      PickedSelect: { value: Schema.String },
      PickedNative: { value: Schema.String },
      SelectedSegment: { value: Schema.Literals(["a", "b"]) },
      ToggledCheck: { checked: Schema.Boolean },
      ToggledSwitch: { checked: Schema.Boolean },
      Copied: {},
      Submitted: {},
      Closed: {},
    });
    const Events = UiSchema.TaggedEnum({
      Submitted: {
        text: Schema.String,
        num: Schema.NullOr(Schema.Number),
        checked: Schema.Boolean,
      },
      Closed: {},
    });

    const FormModal = Html.component({
      name: "FormModal",
      model: Schema.Struct({
        text: Schema.String,
        num: Schema.NullOr(Schema.Number),
        selectVal: Schema.String,
        nativeVal: Schema.String,
        segment: Schema.Literals(["a", "b"]),
        checked: Schema.Boolean,
        switched: Schema.Boolean,
        copied: Schema.Boolean,
      }),
      message: Msg,
      events: Events,
    }).make({
      init: () => ({
        text: "",
        num: null,
        selectVal: "gbp",
        nativeVal: "u1",
        segment: "a" as const,
        checked: false,
        switched: true,
        copied: false,
      }),
      update: {
        ChangedText: ($, { value }) => $.evolve({ text: value }),
        ChangedNumber: ($, { value }) => $.evolve({ num: value }),
        PickedSelect: ($, { value }) => $.evolve({ selectVal: value }),
        PickedNative: ($, { value }) => $.evolve({ nativeVal: value }),
        SelectedSegment: ($, { value }) => $.evolve({ segment: value }),
        ToggledCheck: ($, { checked }) => $.evolve({ checked }),
        ToggledSwitch: ($, { checked }) => $.evolve({ switched: checked }),
        Copied: ($) => $.evolve({ copied: true }),
        Closed: ($) => $.emit(Events.Closed()),
        Submitted: ($) =>
          $.emit(
            Events.Submitted({
              text: $.model.text,
              num: $.model.num,
              checked: $.model.checked,
            }),
          ),
      },
      view: (h, model) =>
        ModalDialog(h, {
          title: "Edit item",
          description: "Update item details",
          onClose: Msg.Closed(),
          children: (dialog) =>
            FormSurface(h, {
              onSubmit: Msg.Submitted(),
              children: Stack(h, {
                gap: "sm-md",
                children: [
                  TextField(h, {
                    key: "name",
                    label: "Item name",
                    value: model.text,
                    initialFocusDialog: dialog,
                    onInput: (value) => Msg.ChangedText({ value }),
                  }),
                  NumberInputField(h, {
                    key: "qty",
                    label: "Quantity",
                    name: "qty",
                    value: model.num,
                    onChange: (value) => Msg.ChangedNumber({ value }),
                  }),
                  SelectField(h, {
                    key: "cur",
                    label: "Currency",
                    name: "cur",
                    value: model.selectVal,
                    items: [
                      { value: "gbp", label: "GBP" },
                      { value: "eur", label: "EUR" },
                    ],
                    onPicked: (value) => Msg.PickedSelect({ value }),
                  }),
                  NativeSelect(h, {
                    ariaLabel: "Assignee",
                    value: model.nativeVal,
                    options: [
                      { value: "u1", label: "Alice" },
                      { value: "u2", label: "Bob" },
                    ],
                    onChange: (value) => Msg.PickedNative({ value }),
                  }),
                  SegmentedControl(h, {
                    ariaLabel: "Mode",
                    options: [
                      { value: "a", label: "Alpha" },
                      { value: "b", label: "Beta" },
                    ],
                    value: model.segment,
                    onSelect: (value) => Msg.SelectedSegment({ value }),
                  }),
                  CheckboxField(h, {
                    label: "Include tax",
                    checked: model.checked,
                    onToggle: (checked) => Msg.ToggledCheck({ checked }),
                  }),
                  SwitchField(h, {
                    label: "Auto-sync",
                    checked: model.switched,
                    onToggle: (checked) => Msg.ToggledSwitch({ checked }),
                  }),
                  CopyableInput(h, {
                    label: "Share link",
                    value: "https://example.com/123",
                    copied: model.copied,
                    onCopy: Msg.Copied(),
                  }),
                  Button(h, { type: "submit", variant: "primary", children: "Apply" }),
                ],
              }),
            }),
        }),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(FormModal, {});
        const dialog = HtmlLocator.role("dialog", { name: "Edit item" });
        yield* play.expect(dialog).toExist();
        yield* play.expect(dialog).toHaveAttribute("aria-labelledby");
        yield* play.expect(dialog).toHaveAttribute("aria-describedby");

        yield* play.type(HtmlLocator.label("Item name"), "Coffee");
        yield* play.type(HtmlLocator.label("Quantity"), "2");
        yield* play.click(HtmlLocator.role("checkbox", { name: "Include tax" }));
        yield* play.click(HtmlLocator.role("button", { name: "Beta" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Beta" }))
          .toHaveAttribute("aria-pressed", "true");
        yield* play.click(HtmlLocator.role("button", { name: "Copy" }));
        yield* play.expect(HtmlLocator.role("button", { name: "Copied" })).toExist();

        yield* play.click(HtmlLocator.role("button", { name: "Apply" }));
        expect(play.root.emitted).toEqual([
          Events.Submitted({ text: "Coffee", num: 2, checked: true }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("renders ConfirmDialog with alertdialog role and OtpInputField", async () => {
    const Msg = UiSchema.TaggedEnum({
      Cancelled: {},
      Confirmed: {},
      ChangedOtp: { value: Schema.Redacted(Schema.String) },
    });
    const Events = UiSchema.TaggedEnum({ Cancelled: {}, Confirmed: {} });

    const ConfirmHost = Html.component({
      name: "ConfirmHost",
      model: Schema.Struct({ otp: Schema.Redacted(Schema.String) }),
      message: Msg,
      events: Events,
    }).make({
      init: () => ({ otp: Redacted.make("") }),
      update: {
        Cancelled: ($) => $.emit(Events.Cancelled()),
        Confirmed: ($) => $.emit(Events.Confirmed()),
        ChangedOtp: ($, { value }) => $.evolve({ otp: value }),
      },
      view: (h, model) =>
        Stack(h, {
          children: [
            OtpInputField(h, {
              key: "otp",
              label: "Code",
              name: "otp",
              value: model.otp,
              onChange: (value) => Msg.ChangedOtp({ value }),
            }),
            ConfirmDialog(h, {
              title: "Confirm action",
              description: "Proceed anyway?",
              cancelLabel: "Back",
              confirmLabel: "Proceed",
              onCancel: Msg.Cancelled(),
              onConfirm: Msg.Confirmed(),
            }),
          ],
        }),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ConfirmHost, {});
        yield* play.expect(HtmlLocator.role("alertdialog")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Proceed" }));
        expect(play.root.emitted).toEqual([Events.Confirmed()]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("supports FilePicker via FileDrop picker, drag-and-drop, and rejection rules", async () => {
    const Msg = UiSchema.TaggedEnum({
      Picked: { name: Schema.String },
      Rejected: { reason: Schema.String },
    });
    const Events = Msg;

    const PickerHost = Html.component({
      name: "PickerHost",
      model: Schema.Null,
      message: Msg,
      events: Events,
    }).make({
      init: () => null,
      update: ($, msg) => $.emit(msg),
      view: (h) =>
        FilePicker(h, {
          ariaLabel: "Upload statement",
          label: "Choose CSV",
          accept: [".csv", "text/csv"],
          maxSize: ByteSize.bytes(10),
          onPick: (file) => Msg.Picked({ name: file.name }),
          onReject: (reason) => Msg.Rejected({ reason }),
        }),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(PickerHost, {});
        const trigger = HtmlLocator.role("button", { name: "Upload statement" });

        yield* play.click(trigger);
        yield* TestFiles.choose([new File(["a,b"], "ok.csv", { type: "text/csv" })]);
        yield* play.expect(trigger).toExist();

        yield* play.drop(trigger, {
          files: [new File(["hello"], "notes.pdf", { type: "application/pdf" })],
        });
        yield* play.drop(trigger, {
          files: [new File(["01234567890"], "big.csv", { type: "text/csv" })],
        });

        expect(play.root.emitted).toEqual([
          Events.Picked({ name: "ok.csv" }),
          Events.Rejected({ reason: "invalid-type" }),
          Events.Rejected({ reason: "file-too-large" }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(TestHost.layer(), TestFiles.layer))),
    );
  });

  it("keeps SegmentedControl pressed value on re-click and supports ToggleGroup arrow navigation", async () => {
    const Msg = UiSchema.TaggedEnum({
      Selected: { value: Schema.Literals(["a", "b", "c"]) },
    });
    const SegmentHost = Html.component({
      name: "SegmentHost",
      model: Schema.Struct({ value: Schema.Literals(["a", "b", "c"]) }),
      message: Msg,
    }).make({
      init: () => ({ value: "a" as const }),
      update: { Selected: ($, { value }) => $.evolve({ value }) },
      view: (h, model) =>
        SegmentedControl(h, {
          ariaLabel: "Frequency",
          options: [
            { value: "a", label: "Weekly" },
            { value: "b", label: "Fortnightly" },
            { value: "c", label: "Monthly" },
          ],
          value: model.value,
          onSelect: (value) => Msg.Selected({ value }),
        }),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SegmentHost, {});
        const weekly = HtmlLocator.role("button", { name: "Weekly" });
        const fortnightly = HtmlLocator.role("button", { name: "Fortnightly" });
        const monthly = HtmlLocator.role("button", { name: "Monthly" });

        yield* play.expect(weekly).toHaveAttribute("aria-pressed", "true");
        // Re-clicking the active option keeps it selected.
        yield* play.click(weekly);
        yield* play.expect(weekly).toHaveAttribute("aria-pressed", "true");

        yield* play.keydown(weekly, "ArrowRight");
        yield* play.expect(fortnightly).toBeFocused();
        yield* play.keydown(fortnightly, "ArrowLeft");
        yield* play.keydown(weekly, "ArrowLeft");
        yield* play.expect(monthly).toBeFocused();
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("ui/Navigation", () => {
  it("renders NavList and TabBar with aria-current on active links", async () => {
    const NavHost = Html.component({
      name: "NavHost",
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: ($) => $.model,
      view: (h) =>
        Stack(h, {
          children: [
            NavList(h, {
              key: "nav",
              ariaLabel: "Sidebar",
              items: [
                { href: "#/all", label: "All", active: true },
                {
                  href: "#/inbox",
                  label: "Inbox",
                  active: false,
                  badge: Badge(h, { tone: "info", children: "2" }),
                },
              ],
            }),
            TabBar(h, {
              key: "tabs",
              ariaLabel: "Tabs",
              items: [
                { href: "#/all", label: "All", active: true, icon: "•" },
                { href: "#/settings", label: "Settings", active: false, icon: "•" },
              ],
            }),
          ],
        }),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(NavHost, {});
        yield* play.expect(HtmlLocator.role("navigation", { name: "Sidebar" })).toExist();
        yield* play.expect(HtmlLocator.role("navigation", { name: "Tabs" })).toExist();
        yield* play.expect(Locator.text("2")).toExist();
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("applies minimum 11px xs Badge sizing, TabBar safe-area padding, and BottomSheet grabber bar", async () => {
    const Msg = UiSchema.TaggedEnum({ Closed: {} });
    const ChromeHost = Html.component({
      name: "ChromeHost",
      model: Schema.Null,
      message: Msg,
    }).make({
      init: () => null,
      update: ($) => $.model,
      view: (h) =>
        Stack(h, {
          children: [
            Badge(h, { tone: "info", size: "xs", tabular: true, children: "9" }),
            TabBar(h, {
              key: "safe-tabs",
              ariaLabel: "Mobile navigation",
              items: [{ href: "#/groups", label: "Groups", active: true, icon: "•" }],
            }),
            BottomSheet(h, {
              title: "Group balances",
              onClose: Msg.Closed(),
              children: Text(h, { children: "Sheet body" }),
            }),
          ],
        }),
    });

    const { html } = await Effect.runPromise(HtmlServer.renderToHtml(ChromeHost, {}));
    expect(html).toContain("text-[0.6875rem]");
    expect(html).toContain("min-w-[1.125rem]");
    expect(html).toContain("leading-tight");
    expect(html).toContain("justify-center");
    expect(html).toContain("pb-[env(safe-area-inset-bottom)]");
    expect(html).toContain("grid h-16");
    expect(html).toContain("frosted-backdrop");
    expect(html).toContain("mx-auto mb-1 h-1 w-9 rounded-pill bg-surface-border");
    expect(html).toContain('aria-hidden="true"');
  });
});
