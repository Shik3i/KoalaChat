export type Message = {
  id: string;
  sender: string;
  body: string;
  html?: string;
  missingKeys?: boolean;
  readBy?: string[];
  attachment?: { name: string; text: boolean };
};

export type Conversation = {
  id: string;
  name: string;
  invited: boolean;
  canSend: boolean;
  canLoadOlder: boolean;
  readTarget?: string;
  privateReadTarget?: string;
  messages: Message[];
};

export type Operation = {
  id: string;
  room: string;
  text: string;
  markdown: boolean;
  asFile: boolean;
  uploaded?: { url: string; encryption: string };
};

export interface Connector {
  readonly account: string;
  readonly ready: boolean;
  conversations(): Conversation[];
  createPrivate(invitee: string): Promise<string>;
  createGroup(name: string, invitees: string[]): Promise<string>;
  accept(room: string): Promise<void>;
  invite(room: string, user: string): Promise<void>;
  leave(room: string): Promise<void>;
  loadOlder(room: string): Promise<void>;
  markRead(room: string, event: string, visibility: "public" | "private"): Promise<void>;
  send(operation: Operation, checkpoint: () => Promise<void>): Promise<void>;
  download(room: string, event: string): Promise<Uint8Array>;
}

export class TooLarge extends Error {}
