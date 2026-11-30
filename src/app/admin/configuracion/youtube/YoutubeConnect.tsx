'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { disconnectYoutube, startYoutubeConnect, testYoutube } from './actions';

const PRIMARY =
  'inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-ink transition hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-40';
const SECONDARY =
  'inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-fg transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-40';

/** El botón que manda a Google. La vuelta la atiende el servidor. */
export function YoutubeConnectButton({ disabled, label = 'Conectar con Google' }: { disabled: boolean; label?: string }) {
  return (
    <form action={startYoutubeConnect} className="mt-4">
      <button type="submit" disabled={disabled} className={PRIMARY}>
        {label}
      </button>
    </form>
  );
}

export function YoutubeConnectedActions() {
  const router = useRouter();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleTest() {
    setMessage(null);
    startTransition(async () => {
      const result = await testYoutube();
      setMessage(result.ok ? { ok: true, text: `La conexión funciona: canal "${result.channelTitle}".` } : { ok: false, text: result.error });
    });
  }

  function handleDisconnect() {
    if (!window.confirm('¿Borrar la conexión con YouTube? Los Shorts dejan de subirse solos hasta volver a conectar.')) return;
    setMessage(null);
    startTransition(async () => {
      const result = await disconnectYoutube();
      if (result.ok) {
        setMessage({ ok: true, text: 'Conexión borrada.' });
        router.refresh();
      } else {
        setMessage({ ok: false, text: result.error });
      }
    });
  }

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        <button onClick={handleTest} disabled={isPending} className={SECONDARY}>
          {isPending ? 'Probando…' : 'Probar la conexión'}
        </button>
        <button onClick={handleDisconnect} disabled={isPending} className={SECONDARY}>
          Desconectar
        </button>
      </div>
      {message && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-sm ${message.ok ? 'bg-accent/10 text-accent' : 'bg-red-500/10 text-red-400'}`}>{message.text}</p>
      )}
    </div>
  );
}
