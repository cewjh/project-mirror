import { useCallback, useEffect, useRef, useState } from "react";
import { Login } from "./Login.tsx";
import { OpenChat } from "./OpenChat.tsx";
import { type Loaded, loadSession, post } from "./session.ts";

/** The address of a chat; every other address is the start page. */
const addressOf = (chatId: string) => `/chat/${chatId}`;

type Shown = { id: string; saved: boolean; draft?: string };

/** The chat of the address, or a new one. The server hears of a new one with its first question. */
function chatToShow(): Shown {
  const id = /^\/chat\/([\w-]+)$/.exec(location.pathname)?.[1];
  return id ? { id, saved: true } : { id: crypto.randomUUID(), saved: false };
}

const goTo = (address: string) => {
  if (location.pathname !== address) history.pushState(null, "", address);
};

export function App() {
  const [state, setState] = useState<Loaded>({ status: "loading" });
  const [chat, setChat] = useState(chatToShow);
  const [loads, setLoads] = useState(0);
  const [problem, setProblem] = useState("");
  const [switchingTo, setSwitchingTo] = useState("");
  const changes = useRef(0);

  const reload = useCallback(async () => setState(await loadSession()), []);
  const toLogin = useCallback(() => setState({ status: "login" }), []);

  // Strict Mode runs this twice in development, where two first requests would start two sessions.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void reload();
  }, [reload]);

  useEffect(() => {
    const show = () => setChat(chatToShow());
    window.addEventListener("popstate", show);
    return () => window.removeEventListener("popstate", show);
  }, []);

  // The user can be changed in another tab; this tab then starts over as that user.
  const ready = state.status === "ready";
  useEffect(() => {
    if (!ready) return;
    const check = async () => {
      const before = changes.current;
      const next = await loadSession();
      // The user was changed here meanwhile, so this result may be old.
      if (before !== changes.current) return;
      if (next.status === "ready" || next.status === "login") setState(next);
    };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [ready]);

  async function changeUser(userId: string) {
    if (switchingTo) return;
    changes.current++;
    setProblem("");
    // Drops the chat first: it belongs to the user before. The select stays, and keeps the focus.
    setSwitchingTo(userId);
    home();
    try {
      const response = await post("/api/user", { userId });
      if (!response.ok && response.status !== 401) {
        setProblem("Kullanıcı değiştirilemedi. Tekrar deneyin.");
      }
    } catch {
      setProblem("Kullanıcı değiştirilemedi. Bağlantınızı kontrol edip tekrar deneyin.");
    }
    // Reads who the cookie names now; a lost session leads to the login screen.
    await reload();
    changes.current++;
    setSwitchingTo("");
  }

  const open = (address: string) => {
    goTo(address);
    setChat(chatToShow());
    window.scrollTo(0, 0);
  };
  const home = () => open("/");
  const session = state.status === "ready" ? state.session : null;

  return (
    <>
      <header className="top wrap">
        <button type="button" className="name" onClick={home}>
          Project Mirror
        </button>
        {session && chat.saved && (
          <button type="button" className="link small new" onClick={home}>
            Yeni sohbet
          </button>
        )}
        {session && (
          <label className="role">
            <span>Kullanıcı</span>
            <select
              value={switchingTo || session.user.id}
              onChange={(event) => changeUser(event.target.value)}
            >
              {session.users.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      {problem && (
        <p className="wrap breach" role="alert">
          {problem}
        </p>
      )}
      {session && !switchingTo && (
        <OpenChat
          key={`${session.user.id}-${chat.id}-${loads}`}
          session={session}
          chatId={chat.id}
          saved={chat.saved}
          onUnauthorized={toLogin}
          onStart={() => {
            goTo(addressOf(chat.id));
            setChat({ ...chat, saved: true });
          }}
          draft={chat.draft}
          onOutdated={(draft) => {
            setChat({ ...chat, saved: true, draft });
            setLoads((n) => n + 1);
          }}
          onOpen={(id) => open(addressOf(id))}
          onHome={home}
        />
      )}
      {state.status === "login" && (
        <Login
          onLogin={() => {
            // A login starts a new session, which cannot open the chats of the one before.
            home();
            return reload();
          }}
        />
      )}
      {(state.status === "loading" || switchingTo) && (
        <p className="wrap small" role="status">
          Yükleniyor…
        </p>
      )}
      {(state.status === "offline" || state.status === "unconfigured") && (
        <main className="wrap start">
          <div className="text">
            <h1>
              {state.status === "offline" ? "Sunucuya ulaşılamadı" : "Uygulama yapılandırılmamış"}
            </h1>
            <p role="alert">
              {state.status === "offline"
                ? "Bağlantınızı kontrol edip tekrar deneyin."
                : "Erişim kodu ya da oturum anahtarı eksik. Uygulamanın sahibine haber verin."}
            </p>
            <button type="button" className="quiet retry" onClick={reload}>
              Tekrar dene
            </button>
          </div>
        </main>
      )}
    </>
  );
}
