import { tool } from "ai";
import { z } from "zod";
import { type DocumentName, documentsFor, type Reader, type Role } from "../access.ts";
import { DOCUMENTS } from "../data/documents.ts";
import { notesForDocument } from "../data/freshness-notes.ts";
import { purpose } from "./run-query.ts";

/** Returns null when this role and reader may read no document. */
export function createReadDocumentTool(role: Role, reader: Reader) {
  const allowed = documentsFor(role, reader);
  if (allowed.length === 0) return null;

  return tool({
    description: "Returns the full text of one company document.",
    inputSchema: z.object({ name: z.enum(allowed as [DocumentName, ...DocumentName[]]), purpose }),
    execute: async ({ name }) => {
      if (!allowed.includes(name)) return { error: "This document is not available." };
      return { name, text: DOCUMENTS[name], notes: notesForDocument(name) };
    },
  });
}
