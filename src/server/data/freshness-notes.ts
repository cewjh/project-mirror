// Code attaches these to tool results, so an agent does not have to ask for them.
import type { DocumentName, TableName } from "../access.ts";

type Note = {
  text: string;
  tables?: TableName[];
  /** Only when this column or metric is used, not on every use of the table. */
  column?: string;
  documents?: DocumentName[];
};

const NOTES: Note[] = [
  {
    text: "TEC-02: From 2026-10-01 attributed figures also count view-through sales; earlier months are not comparable.",
    tables: ["marketing_monthly"],
    column: "attributed_sales",
  },
  {
    text: "TEC-02: From 2026-10-01 attributed figures also count view-through sales; earlier months are not comparable.",
    tables: ["marketing_monthly"],
    column: "attributed_revenue_try",
  },
  {
    text: "README: For customers of 24-30 November the 7-day activation window had not ended.",
    tables: ["product_monthly", "product_daily"],
    column: "activated_7d",
  },
  {
    text: "PIP: 2,594 leads are still open, so November sales results may change.",
    tables: ["sales_monthly"],
  },
  {
    text: "TEC-01: 21-24 November the form-to-CRM transfer slowed down; 682 leads arrived 8.6 hours late on average.",
    tables: ["operations_daily", "system_daily"],
  },
  {
    text: "OPS-01: The 65% occupancy in MTG-02 is outdated; November is about 95%.",
    documents: ["meeting_notes"],
  },
  {
    text: "MTG-03: The 4,000,000 TRY reserve in MTG-02 was raised to 5,000,000 TRY on 18 November.",
    documents: ["meeting_notes"],
  },
  {
    text: "FIN-A2: forecast_collections_try is a forecast; it excludes collections an extra budget might bring.",
    tables: ["finance_facts"],
    column: "forecast_collections_try",
  },
  {
    text: "TEC-04: The lead prioritization tool is planned for 2027-01-18; its 15% capacity gain is unverified.",
    documents: ["technology_report"],
  },
  {
    text: "README: Call notes are selected examples, not a statistical sample.",
    tables: ["call_notes"],
  },
];

// `SELECT *`, `a, *`, or `t.*`, but not COUNT(*) or a multiplication.
const ALL_COLUMNS = /(\bselect(\s+(distinct|all))?|,)\s*\*|\.\s*\*/i;

const names = (sql: string, word: string) => new RegExp(`\\b${word}\\b`, "i").test(sql);

/**
 * `readable` are the tables this reader may query: a note about any other table is never returned,
 * even if the SQL names it. `cells` are result values, because a metric such as
 * forecast_collections_try can arrive as a value.
 */
export function notesForSql(
  sql: string,
  readable: readonly TableName[],
  cells: unknown[] = [],
): string[] {
  const star = ALL_COLUMNS.test(sql);
  const applies = ({ tables = [], column }: Note) => {
    const visible = tables.filter((table) => readable.includes(table));
    if (visible.length === 0) return false;
    const usesTable = visible.some((table) => names(sql, table));
    if (!column) return usesTable;
    return names(sql, column) || cells.includes(column) || (star && usesTable);
  };
  return [...new Set(NOTES.filter(applies).map((note) => note.text))];
}

export function notesForDocument(name: DocumentName): string[] {
  return NOTES.filter((note) => note.documents?.includes(name)).map((note) => note.text);
}
