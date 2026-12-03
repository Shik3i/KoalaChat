export default function initialize(options: { locateFile: (name: string) => string }): Promise<{
  HEAPU8: Uint8Array;
  UTF8ToString(pointer: number): string;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _TessVersion(): number;
  _TessDeleteText(pointer: number): void;
  _koala_ocr(model: number, modelSize: number, rgba: number, width: number, height: number, german: number): number;
}>;
