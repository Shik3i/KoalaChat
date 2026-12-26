import { t } from "./i18n";

/** A step of a call setup must never wait forever: the call would block every later one. */
export function withCallTimeout<T>(step: string, work: Promise<T>, limitMs: number, message = t("calls.setupTimeout")): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        console.warn("Call setup timed out: " + step);
        reject(new Error(message));
      }, limitMs);
    }),
  ]).finally(() => clearTimeout(timer));
}
