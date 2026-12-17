// A tela: liga a conversa, a API e os componentes. `fetch` e relógio são injetáveis, para os testes.
import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "./api/client.ts";
import { decidingCard } from "./chat/state.ts";
import { useChat } from "./chat/use-chat.ts";
import { Composer } from "./components/Composer.tsx";
import { Conversation, EmptyConversation } from "./components/Conversation.tsx";
import type { ErrorHandlers } from "./components/ErrorNotice.tsx";
import { SettingsDialog } from "./components/SettingsDialog.tsx";
import { Waiting } from "./components/Waiting.tsx";
import { applyTheme, canPersist, loadSettings, saveApiUrl, saveTheme } from "./settings/storage.ts";

interface AppProps {
  fetch?: typeof fetch;
  now?: () => number;
}

const BLOCKED = {
  idle: null,
  waiting: "Espere a resposta para enviar outra mensagem ou começar outra conversa.",
  approval: "Aprove ou negue a ação acima para enviar outra mensagem.",
};
const WORKING = {
  message: "O copiloto está trabalhando. Pode levar até 3 minutos.",
  approve: "Aprovação enviada. O copiloto está trabalhando. Pode levar até 3 minutos.",
  deny: "Negativa enviada. O copiloto está terminando a resposta. Pode levar até 3 minutos.",
};

export function App({ fetch, now = Date.now }: AppProps) {
  const [{ apiUrl, theme }, setSettings] = useState(loadSettings);
  const [configuring, setConfiguring] = useState(false);
  const client = useMemo(() => createClient({ baseUrl: apiUrl, ...(fetch ? { fetch } : {}) }), [apiUrl, fetch]);
  useEffect(() => applyTheme(theme), [theme]);
  const { state, send, decide, reset } = useChat(client, now);
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const waiting = state.phase === "waiting";

  const working = WORKING[decidingCard(state)?.decision ?? "message"];

  function startOver(): boolean {
    const done = reset();
    if (done) field.current?.focus();
    return done;
  }

  /** A conversa só existe no servidor anterior: a troca começa outra, e não acontece durante uma espera. */
  function changeApiUrl(url: string) {
    const talking = state.items.length > 0;
    if (!reset()) return;
    saveApiUrl(url);
    setSettings((settings) => ({ ...settings, apiUrl: url }));
    if (talking) field.current?.focus();
  }

  const errorHandlers: ErrorHandlers = {
    settings: () => setConfiguring(true),
    edit: ({ retryText }) => {
      setDraft((written) => (written.trim() === "" ? retryText! : `${retryText}\n${written}`));
      field.current?.focus();
    },
    restart: ({ retryText }) => {
      if (startOver()) send(retryText!);
    },
  };

  return (
    <div className="page">
      <header className="top">
        <h1>War room</h1>
        <div className="actions">
          {state.items.length > 0 && (
            <button type="button" aria-disabled={waiting} aria-describedby="message-note" onClick={startOver}>
              Nova conversa
            </button>
          )}
          <button type="button" className="gear" onClick={() => setConfiguring(true)}>
            <Gear />
            Configuração
          </button>
        </div>
      </header>
      <main>
        <div className="diary">
          {state.items.length === 0 && <EmptyConversation onPick={send} />}
          <Conversation items={state.items} onDecide={decide} errorHandlers={errorHandlers} loadRequest={client.loadRequest} />
          {state.waitingSince !== null && <Waiting since={state.waitingSince} now={now} label={working} />}
        </div>
        <Composer
          ref={field}
          value={draft}
          onChange={setDraft}
          onSend={(text) => {
            if (send(text)) setDraft("");
          }}
          blocked={BLOCKED[state.phase]}
        />
      </main>
      {configuring && (
        <SettingsDialog
          apiUrl={apiUrl}
          theme={theme}
          hasConversation={state.items.length > 0}
          waiting={waiting}
          persistent={canPersist()}
          pageProtocol={location.protocol}
          onSaveApiUrl={changeApiUrl}
          onTheme={(next) => {
            saveTheme(next);
            setSettings((settings) => ({ ...settings, theme: next }));
          }}
          onClose={() => setConfiguring(false)}
        />
      )}
    </div>
  );
}

const Gear = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="12" r="3.5" />
    <circle cx="12" cy="12" r="7" />
    <path d="M12 1.5V5M12 19v3.5M1.5 12H5M19 12h3.5M4.6 4.6 7 7M17 17l2.4 2.4M4.6 19.4 7 17M17 7l2.4-2.4" />
  </svg>
);
