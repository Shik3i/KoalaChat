export type Message = {
  id: string;
  sender: string;
  senderName?: string;
  timestamp: number;
  body: string;
  html?: string;
  missingKeys?: boolean;
  replyTo?: string;
  canReply?: boolean;
  canEdit?: boolean;
  edited?: boolean;
  canRemove?: boolean;
  readBy?: string[];
  attachment?: { name: string; text: boolean };
};

export type Conversation = {
  id: string;
  name: string;
  invited: boolean;
  direct?: string;
  directName?: string;
  favorite: boolean;
  memberCount: number;
  updatedAt: number;
  unread: number;
  canSend: boolean;
  canLoadOlder: boolean;
  readTarget?: string;
  privateReadTarget?: string;
  messages: Message[];
};

export type Contact = { id: string; name: string };

export type Operation = {
  id: string;
  room: string;
  text: string;
  markdown: boolean;
  asFile: boolean;
  replyTo?: string;
  editOf?: string;
  uploaded?: { url: string; encryption: string };
};

export interface Connector {
  readonly account: string;
  readonly ready: boolean;
  conversations(): Conversation[];
  searchContacts(term: string): Promise<Contact[]>;
  createPrivate(invitee: string): Promise<string>;
  createGroup(name: string, invitees: string[]): Promise<string>;
  accept(room: string): Promise<void>;
  invite(room: string, user: string): Promise<void>;
  leave(room: string): Promise<void>;
  setFavorite(room: string, favorite: boolean): Promise<void>;
  loadOlder(room: string): Promise<void>;
  markRead(room: string, event: string, visibility: "public" | "private"): Promise<void>;
  send(operation: Operation, checkpoint: () => Promise<void>): Promise<void>;
  removeMessage(room: string, event: string, transaction: string): Promise<void>;
  download(room: string, event: string): Promise<Uint8Array>;
}

export class TooLarge extends Error {}
export class InvalidRelation extends Error {}
