/** Up to this many options are all chips, with no More chip. */
export const SHOW_ALL_UP_TO = 5;

/** Chips shown before More when there are more options than `SHOW_ALL_UP_TO` and none are pinned. */
export const DEFAULT_PINNED = 4;

export interface ChipLayout {
  /** The option values shown as chips, in order. */
  chips: string[];
  /** Whether a More chip opens the full list. */
  more: boolean;
}

/**
 * Which options of a chip picker are chips and whether it needs a More chip. Nothing for fewer than two options; every
 * option up to `showAllUpTo`; past that the pinned values that exist (in the pinned order, the first
 * `DEFAULT_PINNED` options by default), with More when some option is not a chip.
 */
export function chipLayout(
  values: readonly string[],
  pinned?: readonly string[],
  showAllUpTo: number = SHOW_ALL_UP_TO,
): ChipLayout {
  if (values.length < 2) return { chips: [], more: false };
  if (values.length <= showAllUpTo) return { chips: [...values], more: false };
  const wanted = pinned ?? values.slice(0, DEFAULT_PINNED);
  const chips = [...new Set(wanted)].filter((v) => values.includes(v));
  return { chips, more: values.some((v) => !chips.includes(v)) };
}

/** The value More stands for: the current value when it is an option but not a chip, otherwise null. */
export function moreValue(layout: ChipLayout, values: readonly string[], value: string | null | undefined) {
  if (!layout.more || value == null) return null;
  return values.includes(value) && !layout.chips.includes(value) ? value : null;
}
