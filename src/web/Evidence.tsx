import type { Evidence, Step } from "../shared/ask.ts";
import { agentName, DOCUMENTS, formatCell, groupEvidence } from "./lib/answer.ts";
import { Markdown } from "./Markdown.tsx";
import { TableBox } from "./TableBox.tsx";

function Rows({ columns = [], rows = [], truncated }: Evidence) {
  if (rows.length === 0) return <p>Sorgu satır döndürmedi.</p>;
  return (
    <>
      <TableBox>
        <table className="num">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the rows never change
              <tr key={i}>
                {row.map((cell, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the rows never change
                  <td key={j}>{formatCell(cell, columns[j])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
      {truncated && <p>Yalnızca ilk {rows.length} satır alındı.</p>}
    </>
  );
}

/** Closed: one line. Open: the raw rows and documents the answer rests on, by department. */
export function EvidenceList({ evidence, steps }: { evidence: Evidence[]; steps: Step[] }) {
  if (evidence.length === 0) return null;
  const { groups, summary } = groupEvidence(evidence);
  return (
    <details className="ev">
      <summary className="fold">Kaynaklar: {summary}</summary>
      {groups.map(([agent, items]) => (
        <div key={agent} className="ev-group">
          <h3>{agentName(agent)}</h3>
          {items.map((item) => (
            <details key={item.id}>
              <summary className="fold">
                {item.document
                  ? (DOCUMENTS[item.document] ?? item.document)
                  : // A step and its evidence share the id.
                    (steps.find((step) => step.id === item.id)?.purpose ?? "Veri sorgusu")}
              </summary>
              <div className="ev-body">
                {item.notes.map((note) => (
                  <p key={note}>Uyarı: {note}</p>
                ))}
                {item.kind === "query" ? (
                  <>
                    <Rows {...item} />
                    <details>
                      <summary className="fold">Sorguyu göster</summary>
                      <pre>{item.sql}</pre>
                    </details>
                  </>
                ) : (
                  <div className="doc">
                    <Markdown>{item.text ?? ""}</Markdown>
                  </div>
                )}
              </div>
            </details>
          ))}
        </div>
      ))}
    </details>
  );
}
