import { useState, type KeyboardEvent, type Ref } from "react";
import { checkMessage, MESSAGE_MAX } from "../chat/state.ts";

interface ComposerProps {
  ref: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (value: string) => void;
  /** Só é chamada com uma mensagem válida e sem bloqueio. */
  onSend: (text: string) => void;
  /** Por que não dá para enviar agora; `null` libera. O campo aceita texto de qualquer forma. */
  blocked: string | null;
}

const HINT = "Enter envia. Shift+Enter quebra a linha.";

export function Composer({ ref, value, onChange, onSend, blocked }: ComposerProps) {
  const [tried, setTried] = useState(false);
  const checked = checkMessage(value);
  const problem = checked.ok
    ? null
    : checked.problem === "too-long"
      ? `A mensagem tem ${checked.length} caracteres. O limite é de ${MESSAGE_MAX}.`
      : tried
        ? "Escreva uma mensagem antes de enviar."
        : null;

  function submit() {
    if (blocked !== null) return;
    setTried(!checked.ok);
    if (checked.ok) onSend(checked.text);
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter no meio de uma composição (acentos, IME) confirma o caractere; não envia.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor="message">Mensagem</label>
      <div className="composer-row">
        <textarea
          id="message"
          ref={ref}
          rows={2}
          value={value}
          aria-describedby="message-note"
          aria-invalid={problem !== null}
          onChange={(event) => {
            setTried(false);
            onChange(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        <button type="submit" className="primary" aria-disabled={blocked !== null}>
          Enviar
        </button>
      </div>
      <p id="message-note" className={problem === null ? "note" : "note problem"}>
        {problem ?? blocked ?? HINT}
      </p>
    </form>
  );
}
