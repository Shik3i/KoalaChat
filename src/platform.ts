export interface Platform {
  load(key: string): Promise<string | null>;
  save(key: string, value: string): Promise<void>;
  copy(value: string): Promise<void>;
  openLink(url: string): Promise<void>;
  download(name: string, bytes: Uint8Array): Promise<void>;
}

declare global {
  interface Window {
    koalaPlatform: Platform;
  }
}
