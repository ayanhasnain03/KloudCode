import type { ReactNode } from "react";
import { TextAttributes } from "@opentui/core";
import { useTheme } from "../providers/theme";
import { BRAND } from "../lib/brand";

type HairlineProps = {
  width?: number | `${number}%`;
};

export function Hairline({ width = "100%" }: HairlineProps) {
  const { colors } = useTheme();
  return <box height={1} width={width} backgroundColor={colors.borderSoft} />;
}

type KbdProps = {
  children: string;
};

export function Kbd({ children }: KbdProps) {
  const { colors } = useTheme();
  return (
    <text fg={colors.textMuted} attributes={TextAttributes.BOLD}>
      [{children}]
    </text>
  );
}

type PastelBadgeProps = {
  label: string;
  tone: "build" | "plan" | "success" | "error" | "info" | "neutral";
};

const BADGE_TONES = {
  build: (c: ReturnType<typeof useTheme>["colors"]) => ({
    fg: c.badgeBuildText,
    bg: c.badgeBuildBg,
  }),
  plan: (c: ReturnType<typeof useTheme>["colors"]) => ({
    fg: c.badgePlanText,
    bg: c.badgePlanBg,
  }),
  success: (c: ReturnType<typeof useTheme>["colors"]) => ({
    fg: c.badgeSuccessText,
    bg: c.badgeSuccessBg,
  }),
  error: (c: ReturnType<typeof useTheme>["colors"]) => ({
    fg: c.badgeErrorText,
    bg: c.badgeErrorBg,
  }),
  info: (c: ReturnType<typeof useTheme>["colors"]) => ({
    fg: c.badgeInfoText,
    bg: c.badgeInfoBg,
  }),
  neutral: (c: ReturnType<typeof useTheme>["colors"]) => ({
    fg: c.textMuted,
    bg: c.borderSoft,
  }),
} as const;

export function PastelBadge({ label, tone }: PastelBadgeProps) {
  const { colors } = useTheme();
  const { fg, bg } = BADGE_TONES[tone](colors);

  return (
    <box paddingX={1} backgroundColor={bg} flexShrink={0}>
      <text fg={fg} attributes={TextAttributes.BOLD}>
        {label.toUpperCase()}
      </text>
    </box>
  );
}

type ClipTextProps = {
  children: string;
  tone?: "body" | "muted" | "dim";
  bold?: boolean;
};

/** Single-line text that clips instead of wrapping or spilling layout. */
export function ClipText({
  children,
  tone = "body",
  bold = false,
}: ClipTextProps) {
  const { colors } = useTheme();
  const fg =
    tone === "body"
      ? colors.text
      : tone === "muted"
        ? colors.textMuted
        : colors.textDim;

  return (
    <box flexGrow={1} flexShrink={1} overflow="hidden" minWidth={0}>
      <text
        fg={fg}
        wrapMode="none"
        width="100%"
        attributes={bold ? TextAttributes.BOLD : undefined}
      >
        {children}
      </text>
    </box>
  );
}

type HintRowProps = {
  keys: string;
  label: string;
};

export function HintRow({ keys, label }: HintRowProps) {
  const { colors } = useTheme();
  return (
    <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
      <Kbd>{keys}</Kbd>
      <text fg={colors.textDim}>{label}</text>
    </box>
  );
}

type SectionLabelProps = {
  children: ReactNode;
};

export function SectionLabel({ children }: SectionLabelProps) {
  const { colors } = useTheme();
  return (
    <text fg={colors.textMuted} attributes={TextAttributes.BOLD}>
      {children}
    </text>
  );
}

type MetaCaptionProps = {
  children: ReactNode;
};

export function MetaCaption({ children }: MetaCaptionProps) {
  const { colors } = useTheme();
  return (
    <box flexShrink={1} overflow="hidden" minWidth={0}>
      <text fg={colors.textMuted} wrapMode="none" width="100%">
        {children}
      </text>
    </box>
  );
}

type MessageRailProps = {
  color: string;
};

export function MessageRail({ color }: MessageRailProps) {
  return <box width={1} backgroundColor={color} flexShrink={0} />;
}

type BrandMarkProps = {
  size?: "hero" | "compact";
};

export function BrandMark({ size = "hero" }: BrandMarkProps) {
  const { colors } = useTheme();

  if (size === "compact") {
    return (
      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        <box
          width={3}
          height={1}
          justifyContent="center"
          alignItems="center"
          backgroundColor={colors.borderSoft}
          flexShrink={0}
        >
          <text fg={colors.primary} attributes={TextAttributes.BOLD}>
            {BRAND.monogram}
          </text>
        </box>
        <text fg={colors.text} attributes={TextAttributes.BOLD}>
          {BRAND.name}
        </text>
      </box>
    );
  }

  return (
    <box alignItems="center" gap={2} width="100%" maxWidth={72}>
      <box flexDirection="row" gap={0} alignItems="center">
        <box
          width={5}
          height={3}
          justifyContent="center"
          alignItems="center"
          backgroundColor={colors.borderSoft}
          border
          borderStyle="rounded"
          borderColor={colors.border}
          flexShrink={0}
        >
          <text fg={colors.primary} attributes={TextAttributes.BOLD}>
            {BRAND.monogram}
          </text>
        </box>
        <box paddingLeft={2}>
          <text fg={colors.text} attributes={TextAttributes.BOLD}>
            {BRAND.name}
          </text>
        </box>
      </box>

      <Hairline width={40} />

      <text fg={colors.textMuted}>{BRAND.tagline}</text>
      <text fg={colors.textDim} wrapMode="word" width="100%">
        {BRAND.description}
      </text>
    </box>
  );
}

/** Secondary copy — readable muted tone, never double-dimmed. */
export function MutedText({
  children,
  bold = false,
}: {
  children: ReactNode;
  bold?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <text
      fg={colors.textMuted}
      attributes={bold ? TextAttributes.BOLD : undefined}
    >
      {children}
    </text>
  );
}

/** Tertiary copy for hints and chrome. */
export function DimText({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return <text fg={colors.textDim}>{children}</text>;
}
