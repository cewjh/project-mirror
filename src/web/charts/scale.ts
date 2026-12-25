// Pure chart arithmetic and Turkish number formats.

// Two decimals, or two significant digits for small values such as 0,004.
const full = new Intl.NumberFormat("tr-TR", {
  maximumFractionDigits: 2,
  maximumSignificantDigits: 2,
  roundingPriority: "morePrecision",
});

/** "%12,5", "-%5,2", "1.665 TL". */
export function formatValue(value: number, unit = "") {
  if (unit === "%") return `${value < 0 ? "-" : ""}%${full.format(Math.abs(value))}`;
  return unit ? `${full.format(value)} ${unit}` : full.format(value);
}

/** Short axis labels: "2,5 mn", "10 bin". */
export function formatTick(value: number) {
  const size = Math.abs(value);
  if (size >= 1e9) return `${full.format(value / 1e9)} mr`;
  if (size >= 1e6) return `${full.format(value / 1e6)} mn`;
  if (size >= 1e4) return `${full.format(value / 1e3)} bin`;
  return full.format(value);
}

/** Round tick values that cover all values. A flat series still gets a range. */
export function niceTicks(values: readonly number[], count = 4): number[] {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= min === 0 ? 0 : pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = power * ([1, 2, 2.5, 5, 10].find((m) => m * power >= raw) ?? 10);
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

/** Show every n-th x label so that neighbours do not touch. */
export const labelEvery = (count: number, width: number, labelWidth: number) =>
  Math.max(1, Math.ceil((count * labelWidth) / Math.max(width, 1)));

/** Moves label positions apart to at least `gap`, keeping their order. */
export function spread(positions: readonly number[], gap: number): number[] {
  const order = positions.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < order.length; i++) {
    const previous = order[i - 1];
    const current = order[i];
    if (previous && current) current.y = Math.max(current.y, previous.y + gap);
  }
  const result = [...positions];
  for (const { y, i } of order) result[i] = y;
  return result;
}

/** Bars start at zero; positions are percentages of the track. */
export function barLayout(values: readonly number[]) {
  const min = Math.min(0, ...values);
  const span = Math.max(0, ...values) - min || 1;
  const zero = ((0 - min) / span) * 100;
  const bars = values.map((value) => {
    const width = (Math.abs(value) / span) * 100;
    return { left: value < 0 ? zero - width : zero, width };
  });
  return { zero, bars };
}
