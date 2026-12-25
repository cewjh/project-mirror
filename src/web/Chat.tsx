import { useChat } from "@ai-sdk/react";
import { useEffect, useRef, useState } from "react";
import { Answer, type TurnState } from "./Answer.tsx";
import { buildHistory, isComplete, readAnswer, splitAnswer } from "./lib/answer.ts";
import { AskTransport, type ScreenMessage } from "./lib/transport.ts";
import { Markdown } from "./Markdown.tsx";
import { QuestionForm } from "./QuestionForm.tsx";
import type { Restricted, Session } from "./session.ts";

type Request = { question: string; questionId?: string; rerun?: boolean };

const ANNOUNCE: Record<TurnState, string> = {
  running: "Yanıt hazırlanıyor.",
  done: "Cevap hazır.",
  stopped: "Yanıt durduruldu.",
  failed: "Yanıt tamamlanamadı.",
};

const HIDDEN: Record<Restricted, string> = {
  finance: "finans verilerini",
  meeting_notes: "yönetim toplantı notlarını",
};

const NEEDS: Record<Restricted, string> = {
  finance: "Finans yetkisi gerekir",
  meeting_notes: "Toplantı notu yetkisi gerekir",
};

const accessNote = ({ user, hidden }: Session) =>
  hidden.length === 0
    ? `${user.name} olarak sistemdeki tüm verileri görebilirsiniz.`
    : `${user.name} olarak ${hidden.map((name) => HIDDEN[name]).join(" ve ")} göremezsiniz. Cevaplar bunlar kullanılmadan hazırlanır.`;

type Props = { session: Session; onUnauthorized: () => void; onHome: () => void };

/** One chat of one user. It is remounted, and so emptied, when the user changes. */
export function Chat({ session, onUnauthorized, onHome }: Props) {
  const [transport] = useState(() => new AskTransport(onUnauthorized));
  const { messages, sendMessage, setMessages, status, stop } = useChat<ScreenMessage>({
    transport,
    throttle: 60,
  });
  const requests = useRef(new Map<string, Request>());
  const count = useRef(0);
  const [stopped, setStopped] = useState<ReadonlySet<string>>(new Set());
  const busy = status === "submitted" || status === "streaming";

  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => void stopRef.current(), []);

  const turns = messages.flatMap((message, index) => {
    const request = requests.current.get(message.id);
    if (!request) return [];
    const next = messages[index + 1];
    const view = readAnswer(next?.role === "assistant" ? next.parts : []);
    const running = busy && !messages.slice(index + 1).some((m) => m.role === "user");
    const state: TurnState = running
      ? "running"
      : isComplete(view)
        ? "done"
        : stopped.has(message.id)
          ? "stopped"
          : "failed";
    const unanswered = view.attempt?.mode === "rules" && !request.questionId;
    return [{ id: message.id, index, request, view, state, unanswered }];
  });
  const current = turns.at(-1);
  const earlier = turns.slice(0, -1);

  const lastTurn = useRef<HTMLElement>(null);
  const followUp = earlier.length > 0;
  useEffect(() => {
    if (!current?.id) return;
    if (followUp) lastTurn.current?.scrollIntoView({ block: "start" });
    else window.scrollTo(0, 0);
  }, [current?.id, followUp]);

  // Always mounted, so a screen reader hears each change of state.
  const announcement = (
    <p className="hidden" role="status">
      {current ? ANNOUNCE[current.state] : ""}
    </p>
  );

  function ask(request: Request, keep = turns) {
    if (busy) return;
    const id = `question-${++count.current}`;
    requests.current.set(id, request);
    const history = buildHistory(
      keep
        // History goes to the model, which must never see a rule-based answer.
        .filter(
          (turn) =>
            turn.state === "done" &&
            turn.view.attempt?.mode !== "simulation" &&
            turn.view.attempt?.mode !== "rules",
        )
        .map((turn) => ({ question: turn.request.question, answer: turn.view.text })),
    );
    void sendMessage(
      { id, role: "user", parts: [{ type: "text", text: request.question }] },
      { body: { ...request, history } },
    );
  }

  /** Replaces a turn that did not finish. */
  function retry(index: number, request: Request) {
    setMessages(messages.slice(0, index));
    ask(
      request,
      turns.filter(
        (turn) =>
          turn.index < index && !(request.rerun && turn.request.questionId === request.questionId),
      ),
    );
  }

  if (!current) {
    return (
      <>
        {announcement}
        <main className="wrap start">
          <div className="text">
            <h1>Hangi kararı değerlendirelim?</h1>
            <QuestionForm
              label="Sorunuz"
              placeholder="Sorunuzu yazın"
              enabled={session.freeTextEnabled}
              onAsk={(question) => ask({ question })}
            />
            {!session.freeTextEnabled && (
              <p className="small hint">
                Model anahtarı tanımlı olmadığı için yalnızca hazır sorular çalışır.
              </p>
            )}
            <p className="small note">{accessNote(session)}</p>
            <ul className="ready">
              {session.readyQuestions.map(({ id, text }) => (
                <li key={id}>
                  <button type="button" onClick={() => ask({ question: text, questionId: id })}>
                    {text}
                  </button>
                </li>
              ))}
              {session.lockedQuestions.map(({ text, needs }) => (
                <li key={text} className="locked">
                  {text} <span>{NEEDS[needs]}</span>
                </li>
              ))}
            </ul>
            <p className="small">
              Küçük bir prototip. Haziran-Kasım 2026 şirket verisini kullanır ve yanılabilir. Karar
              sizindir.
            </p>
          </div>
        </main>
      </>
    );
  }

  const { request, view, state } = current;
  return (
    <>
      {announcement}
      <main className="wrap">
        {earlier.map((turn) => {
          const { lead } = splitAnswer(turn.view.text, false);
          return (
            <article key={turn.id} className="earlier">
              <h2 className="asked">{turn.request.question}</h2>
              {turn.state !== "done" && <p className="small">Bu soru yanıtlanmadan kaldı.</p>}
              {turn.state === "done" && (
                <>
                  {lead && (
                    <div className="preview">
                      <Markdown>{lead}</Markdown>
                    </div>
                  )}
                  <details>
                    <summary className="fold">Tüm cevabı göster</summary>
                    <Answer view={turn.view} state={turn.state} unanswered={turn.unanswered} />
                  </details>
                </>
              )}
            </article>
          );
        })}
        <article key={current.id} ref={lastTurn}>
          <h1 className="asked">{request.question}</h1>
          <Answer
            view={view}
            state={state}
            unanswered={current.unanswered}
            onRerun={
              state === "done" && view.attempt?.mode === "recorded" && session.freeTextEnabled
                ? // Without the recorded answer, which the model could otherwise repeat.
                  () => ask({ ...request, rerun: true }, earlier)
                : undefined
            }
            onRetry={() => retry(current.index, request)}
          />
        </article>
        {busy ? (
          <div className="next running">
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setStopped((ids) => new Set(ids).add(current.id));
                void stop();
              }}
            >
              Durdur
            </button>
          </div>
        ) : (
          <div className={session.freeTextEnabled ? "next" : "next still"}>
            <QuestionForm
              label="Devam sorunuz"
              placeholder="Devam sorunuzu yazın"
              enabled={session.freeTextEnabled}
              onAsk={(question) => ask({ question })}
            />
            {!session.freeTextEnabled && (
              <p className="small hint">
                Model anahtarı olmadan yalnızca hazır sorular çalışır.{" "}
                <button type="button" className="link" onClick={onHome}>
                  Hazır sorulara dön
                </button>
              </p>
            )}
          </div>
        )}
      </main>
    </>
  );
}
