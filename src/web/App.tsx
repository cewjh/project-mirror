import { useCallback, useEffect, useRef, useState } from "react";
import { Chat } from "./Chat.tsx";
import { Login } from "./Login.tsx";
import { type Loaded, loadSession, post } from "./session.ts";

export function App() {
  const [state, setState] = useState<Loaded>({ status: "loading" });
  const [chat, setChat] = useState(0);
  const [problem, setProblem] = useState("");
  const [switchingTo, setSwitchingTo] = useState("");
  const changes = useRef(0);

  const reload = useCallback(async () => setState(await loadSession()), []);
  const toLogin = useCallback(() => setState({ status: "login" }), []);

  useEffect(() => {
    void reload();
  }, [reload]);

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
    // Drops the chat first, which also stops a running answer. The select stays, and keeps the focus.
    setSwitchingTo(userId);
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

  const home = () => {
    setChat((n) => n + 1);
    window.scrollTo(0, 0);
  };
  const session = state.status === "ready" ? state.session : null;

  return (
    <>
      <header className="top wrap">
        <button type="button" className="name" onClick={home}>
          Project Mirror
        </button>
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
        <Chat
          // A new user or a new chat starts from nothing.
          key={`${session.user.id}-${chat}`}
          session={session}
          onUnauthorized={toLogin}
          onHome={home}
        />
      )}
      {state.status === "login" && <Login onLogin={reload} />}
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
