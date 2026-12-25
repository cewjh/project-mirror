import type { Evidence, Step } from "../shared/ask.ts";
import { agentName, DOCUMENTS } from "./lib/answer.ts";

export function EvidenceList({ evidence, steps }: { evidence: Evidence[]; steps: Step[] }) {
  if (evidence.length === 0) return null;
  return (
    <section>
      <h2>Kanıtlar ({evidence.length})</h2>
      <p className="small">Cevap için çalışan sorgular ve okunan belgeler</p>
      <div className="ev">
        {evidence.map((item) => {
          const name = item.document ? (DOCUMENTS[item.document] ?? item.document) : "Veri sorgusu";
          // A step and its evidence share the id.
          const purpose = steps.find((step) => step.id === item.id)?.purpose ?? name;
          return (
            <details key={item.id}>
              <summary>
                <b>{agentName(item.agent)}</b>
                <span>{purpose}</span>
              </summary>
              <div className="body">
                {item.sql && <pre>{item.sql}</pre>}
                <p className="small">
                  {item.kind === "query"
                    ? `Kaynak: veri sorgusu, ${item.rowCount.toLocaleString("tr-TR")} satır`
                    : `Kaynak: ${name}`}
                </p>
                {item.notes.map((note) => (
                  <p className="small" key={note}>
                    Uyarı: {note}
                  </p>
                ))}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
