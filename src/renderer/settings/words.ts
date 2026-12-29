import { t } from "@shared/texts";
import { onLinux } from "../host";
import type { ItemId } from "./controls";

/** The words of the settings: some of them name things that are called otherwise on Linux. */

type Words = Partial<Record<ItemId, string>>;

export function nameOf(id: ItemId): string {
  const other: Words = onLinux() ? t().settings.onLinux.items : {};
  return other[id] ?? t().settings.items[id];
}

export function hintOf(id: ItemId): string {
  const hints: Words = t().settings.hints;
  const other: Words = onLinux() ? t().settings.onLinux.hints : {};
  return other[id] ?? hints[id] ?? "";
}
