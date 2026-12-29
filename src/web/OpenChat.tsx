import { type ComponentProps, useEffect, useState } from "react";
import { Chat } from "./Chat.tsx";
import { loadChat, type ScreenMessage, toMessages } from "./chats.ts";

type Props = Omit<ComponentProps<typeof Chat>, "initial"> & {
  /** Whether the server has this chat. Only read when the chat is opened. */
  saved: boolean;
};

/** Loads a saved chat before it is shown; a new one is shown at once. */
export function OpenChat({ saved, ...props }: Props) {
  const { chatId, onHome, onUnauthorized } = props;
  const [state, setState] = useState<ScreenMessage[] | "loading" | "missing" | "offline">(
    saved ? "loading" : [],
  );
  const loading = state === "loading";
  useEffect(() => {
    if (!loading) return;
    let gone = false;
    void loadChat(chatId).then((chat) => {
      if (gone) return;
      if (chat === "unauthorized") onUnauthorized();
      else setState(typeof chat === "string" ? chat : chat.turns.flatMap(toMessages));
    });
    return () => {
      gone = true;
    };
  }, [chatId, loading, onUnauthorized]);

  if (typeof state === "object") return <Chat {...props} initial={state} />;
  if (state === "loading") {
    return (
      <p className="wrap small" role="status">
        Yükleniyor…
      </p>
    );
  }
  const missing = state === "missing";
  return (
    <main className="wrap start">
      <div className="text">
        <h1>{missing ? "Sohbet bulunamadı" : "Sohbet açılamadı"}</h1>
        <p role="alert">
          {missing
            ? "Silinmiş, süresi dolmuş ya da başka bir kullanıcıyla veya tarayıcıda açılmış olabilir."
            : "Bağlantınızı kontrol edip tekrar deneyin."}
        </p>
        <button
          type="button"
          className="quiet retry"
          onClick={missing ? onHome : () => setState("loading")}
        >
          {missing ? "Yeni sohbet" : "Tekrar dene"}
        </button>
      </div>
    </main>
  );
}
