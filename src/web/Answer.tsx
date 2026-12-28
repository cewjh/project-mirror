import { ChartBlock } from "./charts/ChartBlock.tsx";
import { EvidenceList } from "./Evidence.tsx";
import {
  type AnswerView,
  hiddenText,
  isLongLead,
  isTextShown,
  isWorking,
  retryText,
  type Section,
  sourceLabel,
  splitAnswer,
} from "./lib/answer.ts";
import { Markdown } from "./Markdown.tsx";
import { Steps } from "./Steps.tsx";

export type TurnState = "running" | "done" | "stopped" | "failed";

type Props = {
  view: AnswerView;
  state: TurnState;
  /** A free question that no model could answer: the text is a notice, not an answer. */
  unanswered: boolean;
  onRetry?: () => void;
};

const PAIR = ["Karşı görüş", "Bilinmeyenler"];
const starts = (section: Section | undefined, heading = "") =>
  section?.heading.toLocaleLowerCase("tr-TR").includes(heading.toLocaleLowerCase("tr-TR"));

/** The counter view and the unknowns stand side by side, as two short columns. */
function Sections({ sections }: { sections: Section[] }) {
  const groups: Section[][] = [];
  for (const section of sections) {
    const last = groups.at(-1);
    if (last?.length === 1 && starts(last[0], PAIR[0]) && starts(section, PAIR[1]))
      last.push(section);
    else groups.push([section]);
  }
  return groups.map((group) => (
    <div key={group[0]?.heading} className={group.length > 1 ? "block pair" : "block"}>
      {group.map((section) => (
        <div
          key={section.heading}
          className={section.markdown.includes("\n|") ? undefined : "text"}
        >
          <Markdown>{section.markdown}</Markdown>
        </div>
      ))}
    </div>
  ));
}

/** What the coordinator does while no step runs, so that the list never looks frozen. */
function coordinatorText({ retry, steps, text }: AnswerView) {
  if (retry) return retryText(retry);
  if (text !== "") return "Cevap yazılıyor…";
  return steps.length > 0 ? "Cevap hazırlanıyor…" : "Soru inceleniyor…";
}

export function Answer({ view, state, unanswered, onRetry }: Props) {
  const running = state === "running";
  const incomplete = state === "stopped" || state === "failed";
  const { lead, intro, sections, leadReady } = splitAnswer(view.text, running && !view.textDone);
  const working = running && isWorking(view);
  const show = (running ? isTextShown(view) : view.text !== "") && leadReady;
  return (
    <>
      <Steps steps={view.steps} running={running && !show} />
      {running && !show && !working && <p className="small waiting">{coordinatorText(view)}</p>}
      {incomplete && (
        <div className="problem" role="alert">
          <p>
            <b>{state === "stopped" ? "Yanıtı durdurdunuz." : "Yanıt tamamlanamadı."}</b>{" "}
            {state === "failed" && "Bağlantı kesildi ya da sunucu hata verdi. "}
            {view.text && "Aşağıdaki metin yarım kaldı, karar için kullanmayın."}
          </p>
          {onRetry && (
            <button type="button" className="quiet" onClick={onRetry}>
              Tekrar dene
            </button>
          )}
        </div>
      )}
      {view.note && (
        <div className="note small">
          <Markdown>{view.note}</Markdown>
        </div>
      )}
      {show && unanswered && (
        <div className="problem">
          <Markdown>{view.text}</Markdown>
        </div>
      )}
      {show && !unanswered && (
        <div className={incomplete ? "partial" : undefined}>
          {lead && (
            <div className={isLongLead(lead) ? "rec long" : "rec"}>
              <Markdown>{lead}</Markdown>
            </div>
          )}
          {view.hidden.map((note) => (
            <p key={note.area} className="note small">
              {hiddenText(note)}
            </p>
          ))}
          {view.attempt && (
            <div className="source small">
              <p>
                <b>{sourceLabel(view.attempt)}</b>
                <span>Küçük bir prototip, yanılabilir. Karar sizindir.</span>
              </p>
            </div>
          )}
          {intro && (
            <div className={intro.includes("\n|") || intro.startsWith("|") ? undefined : "text"}>
              <Markdown>{intro}</Markdown>
            </div>
          )}
          {view.charts.map((chart, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: charts only append
            <ChartBlock key={i} chart={chart} />
          ))}
          <Sections sections={sections} />
        </div>
      )}
      {/* Below the text, so that the text does not move while someone reads it. */}
      {running && show && view.retry && <p className="small waiting">{retryText(view.retry)}</p>}
      {!running && <EvidenceList evidence={view.evidence} steps={view.steps} />}
    </>
  );
}
