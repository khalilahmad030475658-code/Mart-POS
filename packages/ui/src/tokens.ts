/**
 * Module invariants (Blueprint 7.3 & 7.4):
 * - Single source of truth for light and dark theme color tokens, 4 px spacing grid,
 *   and 6 px control / 8 px panel radii.
 * - Every text/background pair in both themes must satisfy WCAG AA (>= 4.5:1), verified in CI.
 */
export type ThemeName = "light" | "dark";
export type DensityMode = "comfortable" | "compact" | "touch";

export interface ThemeColorTokens {
  readonly bg: {
    readonly page: string;
    readonly surface: string;
    readonly subtle: string;
  };
  readonly border: {
    readonly default: string;
  };
  readonly text: {
    readonly primary: string;
    readonly muted: string;
  };
  readonly brand: {
    readonly default: string;
    readonly strong: string;
    readonly onBrand: string;
  };
  readonly status: {
    readonly success: string;
    readonly warning: string;
    readonly danger: string;
    readonly onDanger: string;
    readonly info: string;
  };
}

export const THEME_TOKENS: Readonly<Record<ThemeName, ThemeColorTokens>> = {
  light: {
    bg: {
      page: "#F6F5F1",
      surface: "#FFFFFF",
      subtle: "#EFEDE7",
    },
    border: {
      default: "#DAD6CC",
    },
    text: {
      primary: "#1B1F23",
      muted: "#5B6470",
    },
    brand: {
      default: "#0B6B5D",
      strong: "#095447",
      onBrand: "#FFFFFF",
    },
    status: {
      success: "#1E7F3E",
      warning: "#B45309",
      danger: "#B42318",
      onDanger: "#FFFFFF",
      info: "#1D5FA8",
    },
  },
  dark: {
    bg: {
      page: "#121413",
      surface: "#1A1D1C",
      subtle: "#232826",
    },
    border: {
      default: "#343A37",
    },
    text: {
      primary: "#ECEAE4",
      muted: "#A2A9A6",
    },
    brand: {
      default: "#3FB6A2",
      strong: "#5CC9B6",
      onBrand: "#121413",
    },
    status: {
      success: "#4CC26F",
      warning: "#E7A04A",
      danger: "#F0746A",
      onDanger: "#121413",
      info: "#6FA8E8",
    },
  },
};

export const SHAPE_AND_SPACING = {
  gridPx: 4,
  radiusControlPx: 6,
  radiusPanelPx: 8,
  borderPx: 1,
  controlHeightPx: {
    compact: 32,
    comfortable: 36,
    touch: 44,
  },
} as const;
