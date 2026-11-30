-- ComparaTech — el reel y la historia automáticos cada media hora.
--
-- CORRER EN EL SQL EDITOR DE SUPABASE cuando el código del 30-11-2026 ya esté
-- publicado (lib/social/meta-daily: horario de 9:00 a 21:00 de Chile y al
-- menos 90 minutos entre un reel y el siguiente; lib/social/meta-story:
-- mismo horario). Mientras no se corra, siguen los horarios fijos de las
-- migraciones 0019 (reel a las 10:30, 12:30 y 15:30) y 0020 (historia a las
-- 12:40 y 15:40).
--
-- Por qué: desde el 23-11-2026 el precio de un producto llega del canal de
-- afiliados o de una revisión a mano, y una oferta relámpago cambia en horas.
-- Con pasadas cada media hora, un precio que entra a las 15:16 tiene su reel
-- a las 15:55 y no a las 10:30 del día siguiente. El código pone el freno:
-- hasta 3 reels al día, uno cada 90 minutos como mínimo, nunca de noche, y
-- una historia al día.
--
-- Las horas están en UTC (pg_cron). 12-23 UTC son las 9:00 a 20:59 de Chile
-- en verano (UTC-3) y las 8:00 a 19:59 en invierno (UTC-4); el código no
-- publica antes de las 9:00 de Chile, así que la pasada de más no hace nada.
--
-- Minutos 25 y 55 (reel) y 28 y 58 (historia): después de la pasada del
-- canal (11 y 41) y de la que pide armar los videos (12 y 42), y lejos de la
-- hora en punto.
--
-- Usa el mismo secreto que las migraciones anteriores ('cron_secret' en
-- Vault). El secreto NO va en este archivo: el repositorio es público.
--
-- Se puede correr más de una vez: primero borra los jobs por nombre y después
-- los vuelve a crear.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid)
from cron.job
where jobname in ('meta-diario-1', 'meta-diario-2', 'meta-diario-3', 'meta-diario', 'historia-diaria');

select cron.schedule(
  'meta-diario',
  '25,55 12-23 * * *',
  $$
  select net.http_get(
    url := 'https://www.comparatech.cl/api/cron/meta-diario',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 300000
  );
  $$
);

select cron.schedule(
  'historia-diaria',
  '28,58 12-23 * * *',
  $$
  select net.http_get(
    url := 'https://www.comparatech.cl/api/cron/historia-diaria',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 120000
  );
  $$
);

-- Lo que quedó: tienen que salir 2 filas, con active = true.
select jobname, schedule, active
from cron.job
where jobname in ('meta-diario', 'historia-diaria');

-- PARA VOLVER A LOS HORARIOS FIJOS: correr de nuevo las migraciones 0019
-- (solo la parte de meta-diario-1/2/3) y 0020.
