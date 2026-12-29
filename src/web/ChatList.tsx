import { useEffect, useState } from "react";
import type { ChatSummary } from "../shared/ask.ts";
import { deleteChat, loadChats } from "./chats.ts";

/** Shown at once; the others are behind a button. */
const SHOWN = 5;

const time = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

/** The earlier chats of this user in this browser. Nothing without one. */
export function ChatList({ onOpen }: { onOpen: (chatId: string) => void }) {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [all, setAll] = useState(false);
  /** The chat whose deletion waits for a second click. */
  const [asked, setAsked] = useState("");
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    let gone = false;
    void loadChats().then((loaded) => {
      if (!gone && typeof loaded === "object") setChats(loaded.chats);
    });
    return () => {
      gone = true;
    };
  }, []);

  async function remove(id: string) {
    setProblem(false);
    setAsked("");
    if (await deleteChat(id)) setChats((before) => before.filter((chat) => chat.id !== id));
    else setProblem(true);
  }

  if (chats.length === 0) return null;
  return (
    <section className="chats" aria-labelledby="chats-title">
      <h2 id="chats-title">Önceki sohbetler</h2>
      <ul>
        {(all ? chats : chats.slice(0, SHOWN)).map(({ id, title, updatedAt }) => (
          <li key={id}>
            <button type="button" className="open" onClick={() => onOpen(id)}>
              <span>{title}</span>
              <small>{time.format(new Date(updatedAt))}</small>
            </button>
            {asked === id && (
              <button type="button" className="link small" onClick={() => setAsked("")}>
                Vazgeç
              </button>
            )}
            <button
              type="button"
              className={asked === id ? "link small breach" : "link small"}
              aria-label={asked === id ? `Silmeyi onayla: ${title}` : `Sil: ${title}`}
              onClick={() => (asked === id ? void remove(id) : setAsked(id))}
            >
              {asked === id ? "Silmeyi onayla" : "Sil"}
            </button>
          </li>
        ))}
      </ul>
      {!all && chats.length > SHOWN && (
        <button type="button" className="link small" onClick={() => setAll(true)}>
          Tümünü göster ({chats.length})
        </button>
      )}
      {problem && (
        <p className="small breach" role="alert">
          Sohbet silinemedi. Tekrar deneyin.
        </p>
      )}
    </section>
  );
}
