/// <reference path="./raw.d.ts" />
// Bundled into the Worker code, never into static assets. Who may read them is decided in access.ts.
import { assumptions } from "../../../data/source/finans/finance.json";
import operations from "../../../data/source/operasyon/operations.md?raw";
import technology from "../../../data/source/teknoloji/technology.md?raw";
import meetingNotes from "../../../data/source/yonetim/meeting_notes.md?raw";
import strategy from "../../../data/source/yonetim/strategy.md?raw";
import type { DocumentName } from "../access.ts";

export const DOCUMENTS: Record<DocumentName, string> = {
  strategy,
  meeting_notes: meetingNotes,
  operations_report: operations,
  technology_report: technology,
  finance_assumptions: assumptions.map(({ id, text }) => `${id}: ${text}`).join("\n"),
};
