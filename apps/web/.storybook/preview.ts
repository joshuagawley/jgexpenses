import "#/styles.css";
import type { Preview } from "@storybook/html-vite";
import { ledgerCoreReady, loadLedgerCore } from "#/state/ledgerCore.ts";

const THEME_LIGHT = "light";
const THEME_DARK = "dark";

const applyTheme = (theme: unknown) => {
  const resolved = theme === THEME_DARK ? THEME_DARK : THEME_LIGHT;
  document.documentElement.dataset.theme = resolved;
  document.body.classList.add("bg-surface-canvas", "text-text-primary", "font-sans", "antialiased");
};

const preview: Preview = {
  loaders: [
    async () => {
      if (!ledgerCoreReady()) {
        await loadLedgerCore();
      }
      return {};
    },
  ],
  globalTypes: {
    theme: {
      description: "Design system color theme",
      toolbar: {
        title: "Theme",
        icon: "circlehollow",
        items: [
          { value: THEME_LIGHT, title: "City Ledger (Light)", icon: "sun" },
          { value: THEME_DARK, title: "Obsidian Precision (Dark)", icon: "moon" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: THEME_LIGHT,
  },
  parameters: {
    layout: "padded",
    backgrounds: { disable: true },
    viewport: {
      options: {
        mobile: {
          name: "Mobile iOS (390×844)",
          styles: { width: "390px", height: "844px" },
          type: "mobile",
        },
        android: {
          name: "Mobile Android (412×915)",
          styles: { width: "412px", height: "915px" },
          type: "mobile",
        },
        tablet: {
          name: "Tablet (768×1024)",
          styles: { width: "768px", height: "1024px" },
          type: "tablet",
        },
        desktop: {
          name: "Desktop (1280×800)",
          styles: { width: "1280px", height: "800px" },
          type: "desktop",
        },
      },
    },
  },
  decorators: [
    (story, context) => {
      applyTheme(context.globals.theme);
      return story();
    },
  ],
};

export default preview;
