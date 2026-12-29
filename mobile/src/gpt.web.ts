import type { Draft, Mode } from './domain';
export const disconnect = async () => {};
export async function connect(_host: string, _token: string): Promise<string> {
  throw new Error('Open the phone app to connect securely.');
}
export async function organize(_host: string, _message: string, _mode: Mode): Promise<Draft[] | null> {
  throw new Error('GPT connections require the phone app.');
}
export const connected = async (_host: string) => false;
