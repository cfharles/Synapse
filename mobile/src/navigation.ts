import { createContext, useContext } from 'react';
import type { Draft, Mode } from './domain';
import type { Workspace } from './workspace';

export type Tab = 'Today' | 'Plan' | 'Library' | 'Settings';
export type Connection = 'Calendar' | 'Daily reminder' | 'GPT';
export type Page =
  | { screen: 'Setup' | 'Privacy' | 'Daily brief' | 'Profile' | 'Remove samples' | 'Erase data' }
  | { screen: 'Connect'; kind: Connection }
  | { screen: 'Capture'; mode?: Mode; date?: string }
  | { screen: 'Review'; drafts: Draft[]; id?: string }
  | { screen: 'Detail' | 'Delete'; id: string };

export type Change = Partial<Workspace> | ((w: Workspace) => Workspace);
export type Model = {
  ws: Workspace;
  change: (c: Change) => Promise<boolean>;
  open: (page: Page) => void;
  back: () => void;
  tab: (name: Tab, filter?: Mode, search?: boolean) => void;
  notice: (message: string) => void;
  toggle: (id: string) => void;
  refresh: () => void;
  revision: number;
  reminder: boolean;
  calendar: boolean;
  finish: (name: string, demo: boolean) => Promise<void>;
};
export const Session = createContext<Model | null>(null);
export function useSession() {
  const value = useContext(Session);
  if (!value) throw new Error('Missing workspace');
  return value;
}
