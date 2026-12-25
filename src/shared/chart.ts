// The chart blocks of show_chart. The agent sends values only, never colors or HTML.
// Plain `enum` instead of `literal`, and no tuples, so the JSON schema stays one Gemini accepts.
import { z } from "zod";

const title = z.string().min(1).max(120);
const label = z.string().min(1).max(80);
const unit = z.string().max(20).optional().describe('Unit of the values, e.g. "TL" or "%"');

const line = z
  .object({
    type: z.enum(["line"]),
    title,
    unit,
    x: z.array(label).min(2).max(31).describe("Time labels in order"),
    series: z
      .array(z.object({ name: label, values: z.array(z.number()).min(2).max(31) }))
      .min(1)
      .max(3),
  })
  .refine((block) => block.series.every((s) => s.values.length === block.x.length), {
    message: "Every series needs one value per x label.",
  });

const bar = z.object({
  type: z.enum(["bar"]),
  title,
  unit,
  bars: z
    .array(z.object({ label, value: z.number() }))
    .min(1)
    .max(12),
});

const table = z
  .object({
    type: z.enum(["table"]),
    title,
    columns: z.array(label).min(1).max(6),
    rows: z
      .array(z.array(z.string().max(80)).max(6))
      .min(1)
      .max(20),
  })
  .refine((block) => block.rows.every((row) => row.length === block.columns.length), {
    message: "Every row needs one cell per column.",
  });

const threshold = z.object({
  type: z.enum(["threshold"]),
  title,
  unit,
  label,
  value: z.number(),
  limit: z.number(),
  met: z.boolean().describe("Whether the value satisfies the limit"),
});

const conflict = z
  .object({
    type: z.enum(["conflict"]),
    title,
    figures: z
      .array(z.object({ source: label, value: label, counts: z.boolean() }))
      .min(2)
      .max(4),
    reason: z.string().min(1).max(300).describe("Why that figure counts"),
  })
  .refine((block) => block.figures.filter((figure) => figure.counts).length === 1, {
    message: "Exactly one figure must count.",
  });

const chain = z.object({
  type: z.enum(["chain"]),
  title,
  steps: z
    .array(z.object({ text: z.string().min(1).max(160), status: z.enum(["known", "suspected"]) }))
    .min(2)
    .max(8),
});

export const chartSchema = z.union([line, bar, table, threshold, conflict, chain]);

export type Chart = z.infer<typeof chartSchema>;
