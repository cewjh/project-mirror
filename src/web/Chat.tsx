import { useChat } from "@ai-sdk/react";
import { useEffect, useRef, useState } from "react";
import { MAX_TURNS } from "../server/config.ts";
import { Answer, type TurnState } from "./Answer.tsx";
import { ChatList } from "./ChatList.tsx";
import { loadTurn, type ScreenMessage, stopTurn, withSaved, withStatus } from "./chats.ts";
import { isComplete, readAnswer, splitAnswer } from "./lib/answer.ts";
import { AskTransport } from "./lib/transport.ts";
import { Markdown } from "./Markdown.tsx";
import { QuestionForm } from "./QuestionForm.tsx";
import type { Restricted, Session } from "./session.ts";

type Request = { question: string; questionId?: string };

/** How often the page asks for an answer that is written without it. */
const POLL_MS = 2000;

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

type Props = {
  session: Session;
  chatId: string;
  /** The saved messages, empty for a new chat. */
  initial: ScreenMessage[];
  onUnauthorized: () => void;
  /** The first question of a new chat was asked. */
  onStart: () => void;
  /** The server knows this chat differently, so it has to be loaded again. */
  onOutdated: (question: string) => void;
  /** The question that found the chat outdated. */
  draft?: string;
  onOpen: (chatId: string) => void;
  onHome: () => void;
};

/** One chat of one user. It is remounted when the user or the chat changes. */
export function Chat(props: Props) {
  const { session, chatId, initial, onUnauthorized, onStart, onOpen, onHome } = props;
  const [transport] = useState(() => new AskTransport(props));
  const { messages, sendMessage, setMessages, status, stop } = useChat<ScreenMessage>({
    id: chatId,
    messages: initial,
    transport,
    throttle: 60,
  });
  const [stopped, setStopped] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState(props.draft);
  const [stopping, setStopping] = useState(false);
  const asking = status === "submitted" || status === "streaming";

  // Leaving the page only closes the connection. The server finishes the answer and saves it.
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => void stopRef.current(), []);

  const turns = messages.flatMap((message, index) => {
    if (message.role !== "user") return [];
    const question = message.parts.find((part) => part.type === "text")?.text ?? "";
    const { questionId, status: saved } = message.metadata ?? {};
    const request: Request = { question, ...(questionId && { questionId }) };
    const next = messages[index + 1];
    const view = readAnswer(next?.role === "assistant" ? next.parts : []);
    const here = asking && !messages.slice(index + 1).some((m) => m.role === "user");
    let state: TurnState = "running";
    if (!here) {
      if (saved === "done") state = "done";
      else if (saved === "stopped" || stopped.has(message.id)) state = "stopped";
      else if (isComplete(view)) state = "done";
      else if (saved === "failed") state = "failed";
    }
    // The server still works on it, or the connection broke and only the server knows how it ended.
    const waiting = state === "running" && !here;
    const unanswered = view.attempt?.mode === "rules" && !questionId;
    return [{ id: message.id, index, request, saved, view, state, waiting, unanswered }];
  });
  const current = turns.at(-1);
  const earlier = turns.slice(0, -1);
  const running = current?.state === "running";
  const busy = running || stopping;

  const waitingFor = current?.waiting ? current.id : undefined;
  // Something of the answer has arrived, or was loaded: the server has the question.
  const known = current?.saved !== undefined || current?.view.attempt !== undefined;
  useEffect(() => {
    if (!waitingFor) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const loaded = await loadTurn(chatId, waitingFor);
      if (gone) return;
      if (typeof loaded === "object" && loaded.turn.status !== "running") {
        setMessages((before) => withSaved(before, loaded.turn));
      } else if (loaded === "unauthorized") {
        onUnauthorized();
      } else if (loaded === "missing" || (loaded === "offline" && !known)) {
        setMessages((before) => withStatus(before, waitingFor, "failed"));
      } else {
        timer = setTimeout(check, POLL_MS);
      }
    };
    void check();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [chatId, waitingFor, known, setMessages, onUnauthorized]);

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

  function ask(request: Request, retryOf?: string) {
    if (busy) return;
    const id = crypto.randomUUID();
    // As long as no answer has started, the server may never have seen the chat.
    const newChat = initial.length === 0 && turns.every(({ view }) => !view.attempt);
    setDraft(undefined);
    if (turns.length === 0) onStart();
    void sendMessage(
      {
        id,
        role: "user",
        parts: [{ type: "text", text: request.question }],
        metadata: request.questionId ? { questionId: request.questionId } : {},
      },
      { body: { ...request, chatId, turnId: id, newChat, retryOf } },
    );
  }

  /** Replaces the last question, which did not finish. */
  function retry(turn: { id: string; index: number; request: Request }) {
    if (busy) return;
    setMessages(messages.slice(0, turn.index));
    ask(turn.request, turn.id);
  }

  async function stopAnswer(id: string) {
    setStopped((ids) => new Set(ids).add(id));
    setStopping(true);
    void stop();
    await stopTurn(chatId, id);
    // The answer can have been finished already; then it counts, also for the next question.
    const loaded = await loadTurn(chatId, id);
    if (typeof loaded === "object" && loaded.turn.status === "done") {
      setMessages((before) => withSaved(before, loaded.turn));
    }
    setStopping(false);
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
            <ChatList onOpen={onOpen} />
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
          {current.waiting ? (
            <p className="small waiting">Cevap hazırlanıyor. Hazır olunca burada görünecek.</p>
          ) : (
            <Answer
              view={view}
              state={state}
              unanswered={current.unanswered}
              onRetry={stopping ? undefined : () => retry(current)}
            />
          )}
        </article>
        {busy ? (
          <div className="next running">
            <button
              type="button"
              className="quiet"
              disabled={stopping}
              onClick={() => void stopAnswer(current.id)}
            >
              {stopping ? "Durduruluyor…" : "Durdur"}
            </button>
          </div>
        ) : turns.length >= MAX_TURNS ? (
          <div className="next still">
            <p className="small">
              Bu sohbet {MAX_TURNS} soruya ulaştı.{" "}
              <button type="button" className="link" onClick={onHome}>
                Yeni sohbet açın
              </button>
            </p>
          </div>
        ) : (
          <div className={session.freeTextEnabled ? "next" : "next still"}>
            <QuestionForm
              label="Devam sorunuz"
              placeholder="Devam sorunuzu yazın"
              enabled={session.freeTextEnabled}
              draft={draft}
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
