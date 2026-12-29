import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { Alert } from 'react-native';
import { origin, readGatewayReply, validToken } from './endpoint';
import { decodeGPT, type Mode } from './domain';

const key = 'synapse.gateway.v1';
const active = new Set<AbortController>();
let generation = 0;
let state: 'ready' | 'connecting' | 'disconnected' = 'ready';
let writes = Promise.resolve();

// Disconnect takes effect immediately, even during a slow Keychain read.
// Native writes cannot be aborted, so always order deletion after a pending set.
function invalidate(next: 'connecting' | 'disconnected') {
  const attempt = ++generation;
  state = next;
  for (const controller of active) controller.abort();
  return attempt;
}

function mutate(work: () => Promise<void>) {
  const result = writes.then(work);
  writes = result.catch(() => {});
  return result;
}

function requireCurrent(attempt: number) {
  if (attempt !== generation) throw new Error('The GPT connection changed. Please try again.');
}

export function disconnect() {
  invalidate('disconnected');
  return mutate(() => SecureStore.deleteItemAsync(key));
}

async function call(host: string, token: string, path: 'check' | 'classify', payload: object) {
  if (!validToken(token))
    throw new Error('Enter your Synapse access token. Keep your OpenAI API key on the server.');
  const url = origin(host) + '/v1/' + path;
  const controller = new AbortController();
  active.add(controller);
  const timeout = setTimeout(() => controller.abort(), path === 'check' ? 10000 : 50000);
  let status: number | undefined;
  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(payload),
    });
    status = response.status;
    if (status !== 200 || response.redirected) throw new Error();
    const reply = await readGatewayReply(response);
    if (controller.signal.aborted) throw new Error();
    return reply;
  } catch {
    controller.abort();
    if (status === 401) throw new Error('Connection refused. Check your Synapse token.');
    if (status === 429) throw new Error('Request limit reached. Try later or use local filing.');
    throw new Error('The gateway didn’t respond as expected. Check your connection or file locally.');
  } finally {
    active.delete(controller);
    clearTimeout(timeout);
  }
}

export async function connect(host: string, token: string): Promise<string> {
  const url = origin(host);
  const attempt = invalidate('connecting');
  const response = await call(url, token.trim(), 'check', {});
  requireCurrent(attempt);
  if (
    !response ||
    typeof response !== 'object' ||
    !('model' in response) ||
    typeof response.model !== 'string' ||
    !/^gpt-[a-zA-Z0-9._-]{1,90}$/.test(response.model)
  ) {
    throw new Error('Could not verify this Synapse gateway.');
  }
  await mutate(async () => {
    requireCurrent(attempt);
    await SecureStore.setItemAsync(key, JSON.stringify({ token: token.trim(), url }), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    // A newer connection attempt may itself fail before it replaces this one.
    // Disconnect already queued a deletion in the other case.
    if (attempt !== generation && state === 'connecting') await SecureStore.deleteItemAsync(key);
  });
  requireCurrent(attempt);
  state = 'ready';
  return url;
}

async function credentials(host: string) {
  if (state !== 'ready') return null;
  const attempt = generation;
  const stored = await SecureStore.getItemAsync(key);
  if (!stored || attempt !== generation) return null;
  try {
    const { url, token } = JSON.parse(stored);
    return url === origin(host) && validToken(token) ? { url, token } : null;
  } catch {
    return null;
  }
}

// Ask immediately before every transmission, even when the editor's consent
// notice has scrolled off the display. Never put the capture in the alert.
function confirmSharing(url: string, mode: Mode, timeZone: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Share this capture with OpenAI?',
      'Send the full text, filing mode (' +
        mode +
        ') and time zone (' +
        timeZone +
        ') through ' +
        url +
        ' so OpenAI can suggest titles, categories and dates. Your saved library and device calendar stay here.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Send to OpenAI', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export async function organize(host: string, message: string, mode: Mode) {
  const attempt = generation;
  const connection = await credentials(host);
  requireCurrent(attempt);
  if (!connection) throw new Error('Reconnect your GPT gateway in Settings.');
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!(await confirmSharing(connection.url, mode, timeZone))) return null;
  // The connection could have changed while the system prompt was open.
  requireCurrent(attempt);
  const response = await call(connection.url, connection.token, 'classify', { message, mode, timeZone });
  requireCurrent(attempt);
  return decodeGPT(response, message, mode);
}

export async function connected(host: string): Promise<boolean> {
  const attempt = generation;
  return !!(await credentials(host)) && attempt === generation;
}
