import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { callbackUrl, readYoutubeConnection, toStatus, youtubeCredentials } from '@/lib/social/youtube';
import { YoutubeConnectButton, YoutubeConnectedActions } from './YoutubeConnect';

export const dynamic = 'force-dynamic';

function formatChile(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

/**
 * Conectar el canal de YouTube. El refresh token nunca llega a esta página:
 * se lee la conexión y se pasa solo su resumen (toStatus).
 */
export default async function YoutubePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const params = await searchParams;
  const hasCreds = youtubeCredentials() !== null;
  const { available, connection } = await readYoutubeConnection(getSupabaseAdmin());
  const status = connection ? toStatus(connection) : null;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/admin/configuracion" className="text-sm text-accent hover:underline">
        ← Configuración
      </Link>
      <h1 className="mt-2 font-heading text-2xl font-bold text-fg">YouTube</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Con esta conexión, cada reel que sale solo a Instagram y Facebook se sube también a YouTube como Short, con el
        mismo video. Conectar no publica nada por sí solo.
      </p>

      {params.ok === '1' && <p className="mt-4 rounded-lg bg-accent/10 px-3 py-2 text-sm text-accent">Conectado. Desde el próximo reel, el Short sube solo.</p>}
      {params.error && <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">{params.error}</p>}

      {!hasCreds && (
        <p className="mt-4 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-400">
          Faltan <code>YOUTUBE_CLIENT_ID</code> y <code>YOUTUBE_CLIENT_SECRET</code> en Railway. Son los del cliente OAuth
          del proyecto de Google Cloud (guía del 29-11). Después de agregarlos, Railway vuelve a desplegar solo.
        </p>
      )}
      {!available && (
        <p className="mt-4 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-400">
          No se pudo leer la configuración privada (tabla de la migración 0013).
        </p>
      )}

      <section className="mt-6 rounded-xl border border-border bg-surface p-5">
        <h2 className="font-heading text-lg font-semibold text-fg">{status ? 'Conectado' : 'Sin conectar'}</h2>
        {status ? (
          <>
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">Canal</dt>
                <dd className="mt-0.5 text-fg">{status.channelTitle}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Conectado</dt>
                <dd className="mt-0.5 text-fg">
                  {formatChile(status.connectedAt)}
                  {status.connectedBy && <span className="text-muted"> · {status.connectedBy}</span>}
                </dd>
              </div>
            </dl>
            <YoutubeConnectedActions />
            <details className="mt-5 border-t border-border pt-4">
              <summary className="cursor-pointer text-sm font-medium text-fg">Volver a conectar</summary>
              <YoutubeConnectButton disabled={!hasCreds || !available} label="Conectar de nuevo con Google" />
            </details>
          </>
        ) : (
          <>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted">
              <li>Toca el botón: se abre Google. Elige la cuenta que maneja el canal de ComparaTech.</li>
              <li>
                Google avisa que la app no está verificada (es tuya): toca <em>Configuración avanzada</em> y después{' '}
                <em>Ir a ComparaTech</em>.
              </li>
              <li>Permite &quot;Administrar tus videos de YouTube&quot; y &quot;Ver tu cuenta de YouTube&quot;. Vuelves aquí solo.</li>
            </ol>
            <YoutubeConnectButton disabled={!hasCreds || !available} />
            <p className="mt-4 text-xs text-muted">
              La dirección de vuelta que tiene que estar en el cliente OAuth de Google Cloud es{' '}
              <code className="break-all text-fg">{callbackUrl()}</code>.
            </p>
          </>
        )}
      </section>
    </main>
  );
}
