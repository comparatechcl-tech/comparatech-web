#!/usr/bin/env node
/**
 * Arma la sesión de Telegram con que el sitio lee solo el canal privado de
 * afiliados de Mercado Libre (src/lib/telegram-user-channel.ts).
 *
 * Lo corre el dueño una sola vez, en su PC:
 *
 *   node scripts/telegram-sesion.mjs
 *
 * Pide el API ID y el API HASH (de https://my.telegram.org → API development
 * tools), el teléfono de la cuenta, el código que llega a Telegram y, si la
 * cuenta tiene, la contraseña de dos pasos. Todo eso lo escribe el dueño: el
 * script no lo guarda en ningún archivo.
 *
 * Al final muestra:
 *  - la sesión, para pegarla en Railway como TELEGRAM_USER_SESSION;
 *  - los canales de la cuenta con su número, para elegir el de afiliados y
 *    pegarlo como CANAL_AFILIADOS_TELEGRAM.
 *
 * La sesión da acceso a toda la cuenta de Telegram: va solo en Railway, nunca
 * en .env.local, en el repositorio ni en un chat. Si se filtra, se cierra
 * desde Telegram → Ajustes → Dispositivos.
 */
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';

const rl = readline.createInterface({ input: stdin, output: stdout });
const ask = async (q) => (await rl.question(q)).trim();

const apiId = Number(await ask('API ID (número de my.telegram.org): '));
const apiHash = await ask('API HASH (32 letras y números): ');
if (!Number.isSafeInteger(apiId) || apiId <= 0 || !/^[0-9a-f]{32}$/i.test(apiHash)) {
  console.error('El API ID o el API HASH no tienen el formato esperado.');
  process.exit(1);
}

const client = new TelegramClient(new StringSession(''), apiId, apiHash, { connectionRetries: 3 });
client.setLogLevel('error');

await client.start({
  phoneNumber: () => ask('Teléfono de la cuenta, con +56: '),
  phoneCode: () => ask('Código que te llegó en Telegram: '),
  password: () => ask('Contraseña de dos pasos (si no tienes, Enter): '),
  onError: (err) => console.error('Telegram:', err.message),
});

console.log('\nListo. Canales de esta cuenta (elige el de afiliados de Mercado Libre):\n');
const dialogs = await client.getDialogs({ limit: 300 });
for (const d of dialogs) {
  if (d.isChannel && !d.isGroup) console.log(`  ${String(d.id).padEnd(18)} ${d.title}`);
}

console.log('\nEn Railway → comparatech-web → Variables, agrega:');
console.log(`  TELEGRAM_API_ID=${apiId}`);
console.log('  TELEGRAM_API_HASH=(el que escribiste)');
console.log('  CANAL_AFILIADOS_TELEGRAM=(el número del canal, con el -100 adelante)');
console.log('  TELEGRAM_USER_SESSION= la línea larga que sigue, completa:\n');
console.log(client.session.save());
console.log('\nNo la pegues en ningún otro lado.');

rl.close();
await client.destroy();
process.exit(0);
