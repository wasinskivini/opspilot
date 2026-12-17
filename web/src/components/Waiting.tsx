import { useEffect, useState } from "react";

interface WaitingProps {
  since: number;
  now: () => number;
  label: string;
}

/** O andamento é anunciado uma vez; o tempo, `role="timer"`, corre à vista sem ser anunciado. */
export function Waiting({ since, now, label }: WaitingProps) {
  const [time, setTime] = useState(now);
  useEffect(() => {
    const tick = setInterval(() => setTime(now()), 1000);
    return () => clearInterval(tick);
  }, [now]);
  const seconds = Math.max(0, Math.floor((time - since) / 1000));
  return (
    <div className="entry waiting">
      <span role="timer" aria-label="Tempo de espera">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
      <p role="status">{label}</p>
    </div>
  );
}
