// Reads numbers in Turkish or English format and recomputes the operations an answer shows.
export type Mention = {
  value: number;
  /** Size of the last shown digit: "4,8 milyon" is shown to 100,000. */
  unit: number;
  percent: boolean;
  /** Written with "bin", "milyon", or "milyar". */
  scaled: boolean;
  raw: string;
};

const MONTHS =
  "Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık|January|February|March|April|May|June|July|August|September|October|November|December";

/** Dates, ids such as STR-02, times, and list numbers are not figures. */
const NOT_FIGURES = [
  /\b\p{Lu}{2,5}-\p{Lu}?\d+(\.\d+)?\b/gu,
  /\b\d{4}-\d{2}(-\d{2})?\b/g,
  /\b\d{1,2}\.\d{1,2}\.\d{4}\b/g,
  new RegExp(`\\b\\d{1,2}(\\s*[-–]\\s*\\d{1,2})?\\s+(${MONTHS})`, "gi"),
  /\b\d{1,2}:\d{2}\b/g,
  /^\s*(#+\s*)?\d{1,2}[.)]\s/gm,
];

const SCALES: Record<string, number> = { bin: 1e3, milyon: 1e6, milyar: 1e9 };
const NUMBER = String.raw`\d+(?:[.,]\d+)*`;

/** "4.786.863" and "4,786,863" are thousands; "466.492,8", "0.60", and "9,74" have decimals. */
export function toNumber(text: string): { value: number; decimals: number } {
  const separators = text.replace(/\d/g, "");
  const last = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
  const mixed = separators.includes(".") && separators.includes(",");
  const grouped = !mixed && /^[1-9]\d{0,2}([.,]\d{3})+$/.test(text);
  if (last < 0 || grouped || (!mixed && separators.length > 1)) {
    return { value: Number(text.replace(/[.,]/g, "")), decimals: 0 };
  }
  const whole = text.slice(0, last).replace(/[.,]/g, "");
  const fraction = text.slice(last + 1);
  return { value: Number(`${whole}.${fraction}`), decimals: fraction.length };
}

export function mentions(text: string): Mention[] {
  let rest = text;
  for (const pattern of NOT_FIGURES) rest = rest.replace(pattern, " ");
  const pattern = new RegExp(
    String.raw`(?<![\p{L}\d_.,])((?<![\p{L}\d])[-−])?(%\s?)?([-−])?(${NUMBER})(\s?%)?(\s(?:bin|milyon|milyar)(?![\p{L}]))?`,
    "gu",
  );
  return [...rest.matchAll(pattern)].map((match) => {
    const [raw, before, percentBefore, after, digits = "", percentAfter, scaleWord] = match;
    const { value, decimals } = toNumber(digits);
    const scale = SCALES[scaleWord?.trim() ?? ""] ?? 1;
    return {
      value: (before || after ? -1 : 1) * value * scale,
      unit: 10 ** -decimals * scale,
      percent: Boolean(percentBefore || percentAfter),
      scaled: scale !== 1,
      raw: raw.trim(),
    };
  });
}

/** Whether the text states this figure, allowing the rounding it is written with (at most 1%). */
export function states(mention: Mention, value: number, tolerance = 0): boolean {
  const difference = Math.abs(Math.abs(mention.value) - Math.abs(value));
  if (difference <= tolerance + 1e-9) return true;
  return difference <= mention.unit / 2 + 1e-9 && difference <= Math.abs(value) * 0.01;
}

const TOKEN = new RegExp(
  String.raw`(?<number>%?\s?${NUMBER}(?:\s?%)?(?:\s(?:bin|milyon|milyar)(?![\p{L}]))?)|(?<equals>[=≈])|(?<op>[×÷*/+−]|(?<=\s)[x-](?=\s))|(?<paren>[()])|(?<unit>(?:TRY|TL|₺|lead|satış|adet|kişi|temsilci)(?![\p{L}]))|(?<other>[^\s])`,
  "gu",
);

type Token = { kind: "number" | "equals" | "op" | "paren" | "unit" | "other"; text: string };

const tokensOf = (line: string): Token[] =>
  [...line.matchAll(TOKEN)].map((match) => {
    const [kind] =
      Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined) ?? [];
    return { kind: kind as Token["kind"], text: match[0] };
  });

const operand = (text: string) => {
  const [mention] = mentions(text);
  if (!mention) return Number.NaN;
  return mention.percent ? mention.value / 100 : mention.value;
};

/** Plain precedence with parentheses; NaN when the tokens are not an expression. */
function evaluate(tokens: Token[]): number {
  let at = 0;
  const next = () => tokens[at]?.text ?? "";
  const factor = (): number => {
    const token = tokens[at++];
    if (!token) return Number.NaN;
    if (token.text === "−" || token.text === "-") return -factor();
    if (token.text === "(") {
      const inner = sum();
      return tokens[at++]?.text === ")" ? inner : Number.NaN;
    }
    return token.kind === "number" ? operand(token.text) : Number.NaN;
  };
  const product = (): number => {
    let value = factor();
    while (/^[×÷*/x]$/.test(next())) {
      const op = tokens[at++]?.text ?? "";
      value = /[÷/]/.test(op) ? value / factor() : value * factor();
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (/^[+−-]$/.test(next())) {
      value = tokens[at++]?.text === "+" ? value + product() : value - product();
    }
    return value;
  };
  const value = sum();
  return at === tokens.length ? value : Number.NaN;
}

export type Operation = { text: string; computed: number; shown: Mention; correct: boolean };

/** Kinds of tokens a calculation consists of. */
const PARTS: Token["kind"][] = ["number", "op", "paren", "unit"];

/**
 * An intermediate step: in "a × b − c = d − c = e" the first result is "d − c", not "d".
 * Null when a single number, or no expression, follows the equals sign.
 */
function stepAfter(tokens: Token[], equals: number): { value: number; unit: number } | null {
  let end = equals + 1;
  while (PARTS.includes(tokens[end]?.kind as Token["kind"])) end++;
  const step = tokens.slice(equals + 1, end).filter((t) => t.kind !== "unit");
  const numbers = step.filter((t) => t.kind === "number").flatMap((t) => mentions(t.text));
  const value = evaluate(step);
  if (numbers.length < 2 || !Number.isFinite(value)) return null;
  // The finest one: "2,9 milyon − 2 milyon" must not pass for a whole million more or less.
  return { value, unit: Math.min(...numbers.map((m) => (m.percent ? m.unit / 100 : m.unit))) };
}

/** Every "a × b − c = d" of the text, recomputed. */
export function operations(text: string): Operation[] {
  return text.split("\n").flatMap((line) => {
    const tokens = tokensOf(line.replace(/\*\*|`|\\/g, " "));
    return tokens.flatMap((token, index) => {
      if (token.kind !== "equals") return [];
      let start = index;
      while (PARTS.includes(tokens[start - 1]?.kind as Token["kind"])) start--;
      const left = tokens.slice(start, index).filter((t) => t.kind !== "unit");
      // A bracket opened by the sentence, not by the calculation.
      const open = () => left.filter((t) => t.text === "(").length;
      const close = () => left.filter((t) => t.text === ")").length;
      while (left[0]?.text === "(" && open() > close()) left.shift();
      if (left.filter((t) => t.kind === "number").length < 2) return [];
      const sign = /^[-−]$/.test(tokens[index + 1]?.text ?? "") ? -1 : 1;
      const result = tokens[index + (sign === -1 ? 2 : 1)];
      const [shown] = result?.kind === "number" ? mentions(result.text) : [];
      const computed = evaluate(left);
      if (!shown || !Number.isFinite(computed)) return [];
      const first = sign * shown.value;
      // A whole last digit, because an answer may cut off instead of rounding.
      const slack = (value: number, unit: number) =>
        Math.max(unit, Math.abs(value) * (token.text === "≈" ? 0.01 : 0.0005)) + 1e-9;
      const candidates = shown.percent ? [computed * 100, computed] : [computed];
      const matches = candidates.some((c) => Math.abs(c - first) <= slack(first, shown.unit));
      const step = matches ? null : stepAfter(tokens, index);
      const correct =
        matches ||
        (step !== null && Math.abs(computed - step.value) <= slack(step.value, step.unit));
      // The first number of a step is not the result, so it does not count as calculated.
      const value = correct && step ? step.value : first;
      const expression = [...left.map((t) => t.text), token.text, result?.text].join(" ");
      return [{ text: expression, computed, shown: { ...shown, value }, correct }];
    });
  });
}

/** Numbers found neither in the sources, nor as the result of a shown operation, nor as a ratio. */
export function untraceable(text: string, sources: number[], shown: Operation[] = []): string[] {
  const known = [...new Set([...sources, ...shown.map((operation) => operation.shown.value)])];
  // Percentage points and fractions are the same figure: 60 in the data, "0,60" in a calculation.
  const isKnown = (m: Mention) =>
    known.some(
      (source) =>
        states(m, source) ||
        (m.percent && states(m, source * 100)) ||
        (Math.abs(source) <= 100 && states(m, source / 100)),
    );
  const isRatio = (m: Mention) =>
    m.percent &&
    known.some((a) =>
      known.some(
        (b) =>
          b !== 0 &&
          [(100 * a) / b, (100 * (a - b)) / b].some(
            (ratio) => Math.abs(Math.abs(ratio) - Math.abs(m.value)) <= m.unit / 2,
          ),
      ),
    );
  // Days, hours, head counts, and years.
  const ordinary = (m: Mention) =>
    !m.percent &&
    Number.isInteger(m.value) &&
    !m.scaled &&
    (Math.abs(m.value) <= 31 || /^20\d\d$/.test(m.raw));
  return [
    ...new Set(
      mentions(text)
        .filter((m) => !ordinary(m) && !isKnown(m) && !isRatio(m))
        .map((m) => m.raw),
    ),
  ];
}
