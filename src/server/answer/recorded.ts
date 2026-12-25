/// <reference types="vite/client" />
// Saved outputs of real runs in data/recorded, bundled into the Worker. Never written by hand.
import { z } from "zod";
import { evidenceSchema, stepSchema } from "../../shared/ask.ts";
import { ROLES, type Role } from "../access.ts";
import { DATA_VERSION } from "../config.ts";

const recordingSchema = z.object({
  questionId: z.string(),
  role: z.enum(ROLES),
  model: z.string(),
  recordedAt: z.string(),
  dataVersion: z.string(),
  steps: z.array(stepSchema),
  evidence: z.array(evidenceSchema),
  text: z.string().min(1),
});

export type Recording = z.infer<typeof recordingSchema>;

const bundled: Record<string, unknown> = import.meta.glob("../../../data/recorded/*.json", {
  eager: true,
  import: "default",
});

/** The recording of this question for exactly this role and the current data, if there is one. */
export function findRecorded(
  questionId: string,
  role: Role,
  files: Record<string, unknown> = bundled,
): Recording | undefined {
  const name = `/${questionId}.${role}.json`;
  const path = Object.keys(files).find((file) => file.endsWith(name));
  const parsed = recordingSchema.safeParse(path && files[path]);
  if (!parsed.success) return undefined;
  const recording = parsed.data;
  const matches =
    recording.questionId === questionId &&
    recording.role === role &&
    recording.dataVersion === DATA_VERSION;
  return matches ? recording : undefined;
}
