import { type FormEvent, useState } from "react";
import { MAX_QUESTION_LENGTH } from "../server/config.ts";

type Props = {
  label: string;
  placeholder: string;
  enabled: boolean;
  /** A question that was typed before but not asked. */
  draft?: string;
  onAsk: (question: string) => void;
};

export function QuestionForm({ label, placeholder, enabled, draft = "", onAsk }: Props) {
  const [value, setValue] = useState(draft);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const question = value.trim();
    if (!question) return;
    onAsk(question);
    setValue("");
  };
  return (
    <>
      <form className="ask" onSubmit={submit}>
        <input
          aria-label={label}
          placeholder={placeholder}
          value={value}
          maxLength={MAX_QUESTION_LENGTH}
          disabled={!enabled}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit" className="go" disabled={!enabled}>
          Sor
        </button>
      </form>
      {value.length >= MAX_QUESTION_LENGTH && (
        <p className="small hint" role="status">
          En fazla {MAX_QUESTION_LENGTH} karakter yazabilirsiniz.
        </p>
      )}
    </>
  );
}
