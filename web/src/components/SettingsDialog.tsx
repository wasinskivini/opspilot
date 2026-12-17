import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiUrlWarning, DEFAULT_API_URL, parseApiUrl } from "../settings/api-url.ts";
import type { Theme } from "../settings/storage.ts";

interface SettingsDialogProps {
  apiUrl: string;
  theme: Theme;
  hasConversation: boolean;
  waiting: boolean;
  /** O navegador guarda a escolha? */
  persistent: boolean;
  pageProtocol: string;
  /** Só com uma URL válida e diferente da atual, depois de `onClose`. */
  onSaveApiUrl: (url: string) => void;
  /** Vale na hora. */
  onTheme: (theme: Theme) => void;
  onClose: () => void;
}

const THEMES: ReadonlyArray<[label: string, theme: Theme]> = [["Sistema", null], ["Claro", "light"], ["Escuro", "dark"]];

/** Montado só enquanto aberto. O `dialog` nativo prende o foco e o devolve a quem o abriu. */
export function SettingsDialog(props: SettingsDialogProps) {
  const { apiUrl, theme, hasConversation, waiting, persistent, pageProtocol, onSaveApiUrl, onTheme, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(apiUrl);
  const [problem, setProblem] = useState<string | null>(null);
  /** A URL válida que espera a confirmação. */
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
    field.current!.focus(); // o nativo escolheria o primeiro botão, "Fechar"
  }, []);

  const close = () => dialog.current!.close();
  function save(url: string) {
    close();
    onSaveApiUrl(url);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting) return;
    const parsed = parseApiUrl(draft);
    if (!parsed.ok) {
      setProblem(parsed.problem);
      field.current!.focus();
    } else if (parsed.url === apiUrl) close();
    else if (hasConversation) setConfirming(parsed.url);
    else save(parsed.url);
  }

  function edit(value: string) {
    setDraft(value);
    setProblem(null);
    setConfirming(null);
  }

  const parsed = parseApiUrl(draft);
  const warning = parsed.ok ? apiUrlWarning(pageProtocol, parsed.url) : null;
  const note = problem ?? (waiting ? "Espere a resposta em andamento para trocar a URL." : warning) ?? "O endereço do servidor do OpsPilot.";

  return (
    <dialog ref={dialog} aria-labelledby="settings-title" onClose={onClose}>
      <div className="settings">
        <div className="settings-head">
          <h2 id="settings-title">Configuração</h2>
          <button type="button" onClick={close}>
            Fechar
          </button>
        </div>
        <form className="settings-group" noValidate onSubmit={submit}>
          <label htmlFor="api-url">URL da API</label>
          <input
            id="api-url"
            ref={field}
            type="url"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            aria-describedby="api-url-note"
            aria-invalid={problem !== null}
            onChange={(event) => edit(event.target.value)}
          />
          <p id="api-url-note" className={problem === null ? "note" : "note problem"}>
            {note}
          </p>
          {confirming === null ? (
            <div className="actions">
              <button type="submit" className="primary" aria-disabled={waiting}>
                Salvar URL
              </button>
              <button type="button" className="large" onClick={() => edit(DEFAULT_API_URL)}>
                Restaurar padrão
              </button>
            </div>
          ) : (
            <>
              <p role="alert">Trocar a URL começa outra conversa: a atual só existe em {apiUrl}.</p>
              <div className="actions">
                <button type="button" className="primary" onClick={() => save(confirming)}>
                  Trocar e começar outra conversa
                </button>
                <button type="button" className="large" autoFocus onClick={() => setConfirming(null)}>
                  Manter a atual
                </button>
              </div>
            </>
          )}
        </form>
        <fieldset className="settings-group">
          <legend>Tema</legend>
          <div className="choices">
            {THEMES.map(([label, value]) => (
              <label key={label}>
                <input type="radio" name="theme" checked={theme === value} onChange={() => onTheme(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {!persistent && <p className="note">Este navegador não guarda a configuração: ela vale só até fechar a página.</p>}
      </div>
    </dialog>
  );
}
