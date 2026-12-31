import { createContext } from "react";

export type Appearance = "light" | "dark";
export const AppearanceContext = createContext<Appearance>("dark");

export function initialAppearance(): Appearance | null {
  try {
    const saved = localStorage.getItem("edca_mobile_theme");
    return saved === "light" || saved === "dark" ? saved : null;
  } catch {
    return null;
  }
}
