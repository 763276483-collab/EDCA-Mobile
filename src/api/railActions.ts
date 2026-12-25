import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

export type RailActionTone = "default" | "primary" | "accent" | "warn" | "danger";

export interface RailAction {
  id: string;
  label: string;
  title?: string;
  icon: React.ReactNode;
  onClick: () => void;
  tone?: RailActionTone;
  active?: boolean;
  disabled?: boolean;
  /** Shows liquid-glass glow + smooth spin animation while refreshing. */
  spinning?: boolean;
  badge?: string | number;
  /** Only render on outer screen (< 600px), e.g., Back button that isn't needed in split view. */
  outerOnly?: boolean;
  /** Hide on wide 3-pane screens (>= 1040px), e.g., Drawer toggle when right pane is already docked. */
  hideWide?: boolean;
}

/**
 * Guarantees a minimum visible spin/pulse duration when clicking Refresh,
 * even if the remote PC responds within milliseconds.
 */
export function useRefreshPulse(minMs = 680) {
  const [pulsing, setPulsing] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  const trigger = useCallback(() => {
    window.clearTimeout(timerRef.current);
    setPulsing(true);
    timerRef.current = window.setTimeout(() => {
      setPulsing(false);
    }, minMs);
  }, [minMs]);

  useEffect(() => {
    return () => window.clearTimeout(timerRef.current);
  }, []);

  return { pulsing, trigger };
}
