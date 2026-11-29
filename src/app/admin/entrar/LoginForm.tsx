'use client';

import { useActionState } from 'react';
import { Loader2 } from 'lucide-react';
import { login, type LoginState } from './actions';

const INITIAL: LoginState = { error: null };

export function LoginForm({ back }: { back: string }) {
  const [state, action, pending] = useActionState(login, INITIAL);

  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
      <input type="hidden" name="volver" value={back} />
      <label className="block text-sm text-muted">
        Nombre
        <input
          name="nombre"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          required
          maxLength={100}
          className="mt-1 block w-full rounded-md border border-border bg-surface2 px-3 py-2.5 text-base text-fg focus:border-accent focus:outline-none"
        />
      </label>
      <label className="block text-sm text-muted">
        Clave
        <input
          name="clave"
          type="password"
          autoComplete="current-password"
          required
          maxLength={200}
          className="mt-1 block w-full rounded-md border border-border bg-surface2 px-3 py-2.5 text-base text-fg focus:border-accent focus:outline-none"
        />
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-red-400">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-accent/90 disabled:opacity-60"
      >
        {pending && <Loader2 size={16} className="animate-spin" aria-hidden />}
        {pending ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}
