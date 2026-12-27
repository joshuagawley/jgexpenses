export interface RegionLocales {
  /** For amounts: the user's own, but always with the digits that amount fields read. */
  readonly numbers: string;
  /** For dates: the language of the app's text, written the way the user's region does. */
  readonly dates: string;
}

/** The language of `messages`. Dates mix words into the text, so they share it. */
const TEXT_LANGUAGE = "en";

export const regionLocales = (tag: string): RegionLocales => {
  // Plain "en" names no region, and the app's English is British.
  const user = new Intl.Locale(tag === TEXT_LANGUAGE ? "en-GB" : tag);
  return {
    numbers: new Intl.Locale(user, { numberingSystem: "latn" }).toString(),
    dates: `${TEXT_LANGUAGE}-${user.maximize().region ?? "GB"}`,
  };
};

export const { numbers: NUMBER_LOCALE, dates: DATE_LOCALE } = regionLocales(navigator.language);
