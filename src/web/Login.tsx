import { type FormEvent, useState } from "react";
import { post } from "./session.ts";

const UNREACHABLE = "Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.";
const ERRORS: Record<number, string> = {
  401: "Erişim kodu yanlış. Kodu kontrol edip tekrar deneyin.",
  429: "Bugün çok fazla yanlış deneme yapıldı. Yarın tekrar deneyin.",
  503: "Uygulama henüz yapılandırılmamış. Uygulamanın sahibine haber verin.",
};

export function Login({ onLogin }: { onLogin: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setError("");
    try {
      const response = await post("/api/login", { accessCode: code });
      if (response.ok) return onLogin();
      setError(ERRORS[response.status] ?? UNREACHABLE);
    } catch {
      setError(UNREACHABLE);
    }
    setSending(false);
  }

  return (
    <main className="wrap start">
      <div className="text">
        <h1>Giriş yapın</h1>
        <form onSubmit={submit}>
          <label className="field" htmlFor="code">
            Erişim kodu
          </label>
          <div className="ask">
            <input
              id="code"
              type="password"
              autoComplete="current-password"
              required
              maxLength={200}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <button type="submit" className="go" disabled={sending}>
              Gir
            </button>
          </div>
        </form>
        <p className="hint breach" role="alert">
          {error}
        </p>
        <p className="hint">
          Sohbetleriniz bu tarayıcıda yeniden açabilmeniz için 7 gün saklanır. Sorular ve cevaplar,
          hataları inceleyebilmek için kaydedilir.
        </p>
      </div>
    </main>
  );
}
