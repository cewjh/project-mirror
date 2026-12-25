// The single source of truth for what each role and agent may reach. Anything unknown is denied.

export const ROLES = ["top_management", "finance", "department_employee"] as const;
export type Role = (typeof ROLES)[number];

export const EXPERTS = [
  "marketing",
  "sales",
  "operations",
  "product",
  "technology",
  "finance",
] as const;
export type Expert = (typeof EXPERTS)[number];

export type Reader = Expert | "orchestrator" | "single_agent";
export type DatabaseName = "company" | "finance";

const EXPERT_DATA = {
  marketing: { database: "company", tables: ["marketing_monthly", "ads_daily"] },
  sales: {
    database: "company",
    tables: ["sales_monthly", "sales_daily", "lost_reasons_monthly", "call_notes"],
  },
  operations: { database: "company", tables: ["operations_daily"] },
  product: { database: "company", tables: ["product_monthly", "product_daily"] },
  technology: { database: "company", tables: ["system_daily"] },
  finance: { database: "finance", tables: ["cash_ledger", "finance_facts"] },
} as const satisfies Record<Expert, { database: DatabaseName; tables: readonly string[] }>;

export type TableName = (typeof EXPERT_DATA)[Expert]["tables"][number];

const FINANCE_ROLES: readonly Role[] = ["top_management", "finance"];

const DOCUMENT_ACCESS = {
  strategy: { roles: ROLES, reader: "orchestrator" },
  meeting_notes: { roles: ["top_management"], reader: "orchestrator" },
  operations_report: { roles: ROLES, reader: "operations" },
  technology_report: { roles: ROLES, reader: "technology" },
  finance_assumptions: { roles: FINANCE_ROLES, reader: "finance" },
} as const satisfies Record<string, { roles: readonly Role[]; reader: Reader }>;

export type DocumentName = keyof typeof DOCUMENT_ACCESS;

export function expertsFor(role: Role): Expert[] {
  if (!ROLES.includes(role)) return [];
  return EXPERTS.filter(
    (expert) => EXPERT_DATA[expert].database !== "finance" || FINANCE_ROLES.includes(role),
  );
}

/** What some roles may not see. The screen and the prompts name it to the user. */
export type Restricted = "finance" | "meeting_notes";

export function hiddenFrom(role: Role): Restricted[] {
  const hidden: Restricted[] = [];
  if (!expertsFor(role).includes("finance")) hidden.push("finance");
  if (!documentsFor(role, "orchestrator").includes("meeting_notes")) hidden.push("meeting_notes");
  return hidden;
}

export function dataOf(expert: Expert): { database: DatabaseName; tables: readonly TableName[] } {
  if (!EXPERTS.includes(expert)) throw new Error("Unknown expert");
  return EXPERT_DATA[expert];
}

/** The databases a reader may query for this role. The orchestrator queries none. */
export function databasesFor(role: Role, reader: Reader): DatabaseName[] {
  const experts = expertsFor(role);
  const used = reader === "single_agent" ? experts : experts.filter((expert) => expert === reader);
  return [...new Set(used.map((expert) => EXPERT_DATA[expert].database))];
}

/** The tables a reader may query for this role. */
export function tablesFor(role: Role, reader: Reader): TableName[] {
  const experts = expertsFor(role);
  const used = reader === "single_agent" ? experts : experts.filter((expert) => expert === reader);
  return used.flatMap((expert) => [...EXPERT_DATA[expert].tables]);
}

export function documentsFor(role: Role, reader: Reader): DocumentName[] {
  const knownReader =
    reader === "orchestrator" || reader === "single_agent" || expertsFor(role).includes(reader);
  if (!knownReader) return [];
  return (Object.keys(DOCUMENT_ACCESS) as DocumentName[]).filter((name) => {
    const document: { roles: readonly Role[]; reader: Reader } = DOCUMENT_ACCESS[name];
    return (
      document.roles.includes(role) && (reader === "single_agent" || document.reader === reader)
    );
  });
}
