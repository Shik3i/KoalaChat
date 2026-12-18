import type { KoalaActivity } from "../../desktop/pet-contract.cjs";

const ink = "#343450";
const ivory = "#fff1df";
const mint = "#a9ddc0";
const blue = "#a8cfeb";
const peach = "#f3a5a8";
const gold = "#f7cd86";
const colors = [mint, blue, gold] as const;
export const PET_VARIANTS = 3;
export const PET_PHRASE_SECONDS = 3.6;

/** Requisites and accents in the original 256px cell. The atlas supplies the koala itself. */
export function drawPetEffect(ctx: CanvasRenderingContext2D, activity: KoalaActivity, variant: number, time: number,
  reduced: boolean) {
  const phase = reduced ? 0.32 : (time % PET_PHRASE_SECONDS) / PET_PHRASE_SECONDS;
  const beat = phase * Math.PI * 2;
  const color = colors[variant] ?? mint;
  const rect = (x: number, y: number, w: number, h: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
  };
  const panel = (x: number, y: number, w: number, h: number, fill: string) => {
    rect(x + 3, y, w - 6, h, ink);
    rect(x, y + 3, w, h - 6, ink);
    rect(x + 3, y + 3, w - 6, h - 6, fill);
  };
  const star = (x: number, y: number, fill: string, size = 4) => {
    rect(x - size, y - 1, size * 2 + 2, 3, fill);
    rect(x, y - size, 2, size * 2 + 2, fill);
  };
  switch (activity) {
    case "typing": {
      const short = variant === 1;
      const x = short ? 93 : 80;
      const w = short ? 70 : 96;
      const keyCount = short ? 5 : 7;
      const stroke = Math.floor(phase * (variant === 2 ? 31 : short ? 10 : 21));
      panel(x, 191, w, 24, short ? "#d7d0de" : "#aaaac0");
      rect(x + 8, 209, w - 16, 2, "#77758f");
      for (let i = 0; i < keyCount; i++) {
        const keyX = x + 7 + i * 12;
        const down = i === (stroke * 3) % keyCount;
        rect(keyX, 196, 8, 4, down ? color : ivory);
        rect(keyX, 203, 8, 3, down && variant === 2 ? peach : ivory);
      }
      const left = stroke % 2 === 0;
      const pawY = 185 + (reduced ? 0 : Math.round(Math.abs(Math.sin(beat * 5)) * 5));
      panel(96 + (left ? 0 : 44), pawY, 18, 10, "#beb0b6");
      if (variant === 2 && !reduced) star(178, 181, gold, 3);
      break;
    }
    case "speaking": {
      panel(142, 38, 58, 31, ivory);
      rect(154, 68, 11, 5, ink);
      rect(154, 73, 5, 3, ink);
      for (let i = 0; i < 5; i++) {
        const h = variant === 0 ? 5 : 4 + Math.round(12 * Math.abs(Math.sin(beat * (variant + 1) - i * .58)));
        const y = variant === 0 && !reduced ? Math.sin(beat * 2 - i) * 3 : 0;
        rect(151 + i * 9, 53 - h / 2 + y, 4, h, variant === 2 && i % 2 ? peach : "#60607d");
      }
      break;
    }
    case "listening": {
      const shift = variant === 2 && !reduced ? Math.sin(beat) * 3 : 0;
      const right = variant === 1;
      if (!right) panel(54, 95, 14, 29, color);
      if (variant !== 0) panel(188, 95, 14, 29, color);
      if (variant === 2) {
        rect(73, 70, 18, 4, ink); rect(88, 65, 75, 4, ink); rect(162, 70, 19, 4, ink);
      }
      const x = right ? 205 : 40;
      for (let i = 0; i < 2; i++) {
        rect(x + i * 4, 97 - i * 6 + shift, 4, 3, color);
        rect(x + i * 4, 113 + i * 6 + shift, 4, 3, color);
      }
      break;
    }
    case "thinking": {
      rect(145, 75, 5, 4, color);
      rect(154, 67, 7, 5, color);
      panel(161, 36, 44, 29, ivory);
      if (variant === 0) {
        for (let i = 0; i < 3; i++) rect(170 + i * 10, 48, 5, 5, Math.floor(phase * 9) % 3 === i ? "#70877d" : "#47475f");
      } else if (variant === 1) {
        star(181, 49, "#836a94", reduced ? 5 : 4 + Math.round((1 + Math.sin(beat * 2)) * 2));
        rect(181, 56, 4, 3, "#836a94");
      } else {
        rect(169, 48, 28, 5, "#a29bbb");
        rect(169, 48, 5 + Math.floor(phase * 23), 5, "#667a73");
      }
      break;
    }
    case "alert":
    case "ringing":
    case "calling": {
      const y = 44 - (reduced ? 0 : Math.max(0, Math.sin(beat * 2)) * 6);
      panel(160, y, 24, 24, color);
      if (activity === "alert") {
        if (variant === 0) { rect(170, y + 4, 4, 8, ink); rect(170, y + 15, 4, 4, ink); }
        else if (variant === 1) star(171, y + 11, ink, 5);
        else { rect(165, y + 7, 14, 10, ink); rect(169, y + 8, 6, 3, ivory); }
      } else {
        rect(166, y + 7, 4, 10, ink);
        rect(174, y + 7, 4, 10, ink);
        rect(166, y + 15, 12, 4, ink);
        if (variant !== 0) star(190, y + 4, variant === 1 ? blue : gold, 3);
      }
      break;
    }
    case "happy": {
      const spread = reduced ? 1 : Math.sin(Math.min(1, time / 1.6) * Math.PI / 2);
      for (let i = 0; i < 5; i++) {
        const x = 128 + (i - 2) * (25 + spread * 11);
        const y = 77 - spread * (31 - Math.abs(i - 2) * 8) + (reduced ? 0 : 4 * Math.sin(beat + i));
        if (variant === 0) star(x, y, i % 2 ? gold : ivory, 4);
        else if (variant === 1) {
          rect(x - 4, y, 4, 4, peach); rect(x + 2, y, 4, 4, peach);
          rect(x - 4, y + 3, 10, 3, peach); rect(x - 1, y + 6, 4, 3, peach);
        } else rect(x, y, 5, i % 2 ? 3 : 7, [mint, peach, gold][i % 3]!);
      }
      break;
    }
    case "sleep": {
      if (variant === 2) {
        rect(167, 107, 30, 63, "#7b698b"); rect(167, 110, 30, 4, gold);
        rect(173, 120, 19, 45, "#ae97ad"); star(182, 136, ivory, 5);
        break;
      }
      for (let i = 0; i < 3; i++) {
        const h = (phase + i / 3) % 1;
        const x = 166 + i * 9;
        const y = 131 - h * 33;
        ctx.save();
        if (!reduced) ctx.globalAlpha *= Math.sin(Math.PI * h);
        if (variant === 1) star(x, y, i === 1 ? gold : blue, 3 + i);
        else {
          rect(x, y, 9, 2, blue);
          rect(x + 3, y + 2, 4, 3, blue);
          rect(x, y + 5, 9, 2, blue);
        }
        ctx.restore();
      }
      break;
    }
    case "walking": {
      for (let i = 0; i < 3; i++) {
        const offset = (phase + i / 3) % 1;
        if (variant === 1) star(74 - i * 8, 221 - offset * 14, mint, 2);
        else rect(77 - i * 8, 223 - offset * 9, variant === 0 ? 5 : 3, 3, variant === 0 ? "#9b8e9f" : gold);
      }
      break;
    }
    case "idle":
      break;
  }
}
