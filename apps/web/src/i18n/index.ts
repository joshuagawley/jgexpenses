import { en, type Messages } from "#/i18n/en.ts";
import { pseudo } from "#/i18n/pseudo.ts";

const usesPseudo =
  import.meta.env.DEV && new URLSearchParams(globalThis.location?.search).has("pseudo");

/** The text shown to the user. English is the only language so far. */
export const messages: Messages = usesPseudo ? pseudo(en) : en;
