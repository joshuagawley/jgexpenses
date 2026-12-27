const MARK = "\u0000";

/** The text on either side of the amount in a message, for showing the amount in bold. */
export const aroundAmount = (message: (amount: string) => string): readonly [string, string] => {
  const [before = "", after = ""] = message(MARK).split(MARK);
  return [before, after];
};
