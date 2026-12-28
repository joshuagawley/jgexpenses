import { UiAtom } from "@effect/ui";
import { Effect, Option, Schema } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Atom, AtomRegistry } from "effect/reactivity";
import { emptyWorkspace, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

export const ThemePreference = Schema.Literals(["system", "light", "dark"]);
export type ThemePreference = typeof ThemePreference.Type;

export const THEME_STORAGE_KEY = "jgexpenses:theme";

export const readSavedTheme: Effect.Effect<ThemePreference, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.get(THEME_STORAGE_KEY)).pipe(
    Effect.map((saved) =>
      Option.getOrElse(Schema.decodeUnknownOption(ThemePreference)(saved), () => "system" as const),
    ),
    Effect.orElseSucceed(() => "system" as const),
  );

export const saveTheme = (
  theme: ThemePreference,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) => kv.set(THEME_STORAGE_KEY, theme)).pipe(Effect.ignore);

const SHORTCUTS_STORAGE_KEY = "jgexpenses:shortcuts";

/** Single-key shortcuts are on unless they were turned off in Settings. */
export const readSavedShortcuts: Effect.Effect<boolean, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.get(SHORTCUTS_STORAGE_KEY)).pipe(
    Effect.map((saved) => saved !== "off"),
    Effect.orElseSucceed(() => true),
  );

export const saveShortcuts = (
  enabled: boolean,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) =>
    kv.set(SHORTCUTS_STORAGE_KEY, enabled ? "on" : "off"),
  ).pipe(Effect.ignore);

export const LAST_GROUP_STORAGE_KEY = "jgexpenses:lastGroupId";

export const readSavedLastGroupId: Effect.Effect<string, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.get(LAST_GROUP_STORAGE_KEY)).pipe(
    Effect.map((saved) => saved ?? ""),
    Effect.orElseSucceed(() => ""),
  );

export const saveLastGroupId = (
  groupId: string,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) =>
    groupId ? kv.set(LAST_GROUP_STORAGE_KEY, groupId) : kv.remove(LAST_GROUP_STORAGE_KEY),
  ).pipe(Effect.ignore);

export const workspaceAtom = Atom.make<WorkspaceSnapshot>(emptyWorkspace).pipe(Atom.keepAlive);
export const WorkspaceAtom = UiAtom.share(workspaceAtom, {
  name: "Workspace",
  schema: WorkspaceSnapshot,
});

export const onlineAtom = Atom.make<boolean>(true).pipe(Atom.keepAlive);
export const OnlineAtom = UiAtom.share(onlineAtom, {
  name: "Online",
  schema: Schema.Boolean,
});

export const themeAtom = Atom.make<ThemePreference>("system").pipe(Atom.keepAlive);
export const ThemeAtom = UiAtom.share(themeAtom, {
  name: "Theme",
  schema: ThemePreference,
});

export const shortcutsAtom = Atom.make<boolean>(true).pipe(Atom.keepAlive);
export const ShortcutsAtom = UiAtom.share(shortcutsAtom, {
  name: "Shortcuts",
  schema: Schema.Boolean,
});

export const sessionErrorAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);
export const SessionErrorAtom = UiAtom.share(sessionErrorAtom, {
  name: "SessionError",
  schema: Schema.NullOr(Schema.String),
});

export const makeAtomRegistryLayer = (initial?: {
  readonly workspace?: WorkspaceSnapshot;
  readonly online?: boolean;
  readonly theme?: ThemePreference;
  readonly shortcuts?: boolean;
  readonly sessionError?: string | null;
}) => {
  const initialValues: Array<readonly [Atom.Atom<unknown>, unknown]> = [];
  if (initial?.workspace !== undefined) initialValues.push([workspaceAtom, initial.workspace]);
  if (initial?.online !== undefined) initialValues.push([onlineAtom, initial.online]);
  if (initial?.theme !== undefined) initialValues.push([themeAtom, initial.theme]);
  if (initial?.shortcuts !== undefined) initialValues.push([shortcutsAtom, initial.shortcuts]);
  if (initial?.sessionError !== undefined) {
    initialValues.push([sessionErrorAtom, initial.sessionError]);
  }
  return AtomRegistry.layerOptions({ initialValues });
};
