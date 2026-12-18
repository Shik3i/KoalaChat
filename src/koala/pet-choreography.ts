import type { PetAct } from "../../desktop/pet-contract.cjs";
import { ease } from "./pet-acts";
import type { SpriteStage } from "./sprite";

const ink = "#34334c";
const edge = "#56546d";
const fur = "#c8b7b9";
const furLight = "#e3d3cc";
const white = "#fff2df";
const red = "#eaa0ac";
const mint = "#a9dfbf";
const sky = "#a9d8ec";
const gold = "#f0c482";
const plum = "#bda7df";
const shade = "#74738c";
const tau = 2 * Math.PI;

type Point = readonly [number, number];
type Key = readonly [number, number];
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const between = (t: number, a: number, b: number) => ease((t - a) / (b - a));
const windowOf = (t: number, a: number, b: number, c: number, d: number) => between(t, a, b) * (1 - between(t, c, d));

function keys(t: number, sequence: readonly Key[]): number {
  for (let i = 1; i < sequence.length; i++) {
    const [end, value] = sequence[i]!;
    if (t <= end) {
      const [start, previous] = sequence[i - 1]!;
      return lerp(previous, value, between(t, start, end));
    }
  }
  return sequence.at(-1)![1];
}

function box(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

function shape(ctx: CanvasRenderingContext2D, color: string, points: readonly Point[]) {
  ctx.beginPath();
  for (const [i, [x, y]] of points.entries()) {
    if (i === 0) ctx.moveTo(Math.round(x), Math.round(y));
    else ctx.lineTo(Math.round(x), Math.round(y));
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function line(ctx: CanvasRenderingContext2D, color: string, w: number, a: Point, b: Point, control?: Point) {
  ctx.beginPath();
  ctx.moveTo(...a);
  if (control) ctx.quadraticCurveTo(...control, ...b);
  else ctx.lineTo(...b);
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.stroke();
}

function rounded(ctx: CanvasRenderingContext2D, fill: string, x: number, y: number, w: number, h: number, cut = 4) {
  shape(ctx, fill, [[x + cut, y], [x + w - cut, y], [x + w, y + cut], [x + w, y + h - cut],
    [x + w - cut, y + h], [x + cut, y + h], [x, y + h - cut], [x, y + cut]]);
}

function mirror(ctx: CanvasRenderingContext2D, facing: number, paint: () => void) {
  ctx.save();
  if (facing < 0) {
    ctx.translate(256, 0);
    ctx.scale(-1, 1);
  }
  paint();
  ctx.restore();
}

function spark(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, r = 4) {
  shape(ctx, color, [[x, y - r], [x + 1, y - 1], [x + r, y], [x + 1, y + 1],
    [x, y + r], [x - 1, y + 1], [x - r, y], [x - 1, y - 1]]);
}

/** Match the shading and stepped outline of the sprite's own paw. */
function paw(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, anchor?: Point) {
  if (anchor) {
    const elbow = [lerp(anchor[0], x, .48), lerp(anchor[1], y, .64) + 4] as const;
    line(ctx, edge, 15, anchor, [x, y], elbow);
    line(ctx, fur, 11, anchor, [x, y], elbow);
  }
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.rotate(angle);
  rounded(ctx, ink, -9, -6, 20, 15, 5);
  rounded(ctx, fur, -8, -6, 17, 12, 4);
  box(ctx, furLight, -5, -5, 10, 3);
  box(ctx, edge, 5, 1, 3, 5);
  ctx.restore();
}

function yoyo(t: number, v: number): SpriteStage {
  const ready = windowOf(t, .02, .16, .85, .99);
  const run = clamp((t - .16) / .68);
  const turns = run * (v === 1 ? 2 : 3) * tau;
  const flick = Math.sin(turns);
  const drop = .5 - .5 * Math.cos(turns);
  const hand: Point = [151 + 14 * ready + 3 * flick, 180 - 5 * ready + 2 * Math.sin(turns * 2)];
  const toy: Point = [hand[0] + ready * (v === 1 ? 38 * flick : v === 2 ? 28 * flick : 7 * flick),
    hand[1] + 8 + ready * (v === 1 ? 29 + 10 * drop : 60 * drop)];
  const color = [red, mint, gold][v]!;
  return {
    tilt: ready * (-.055 + .035 * flick), stretch: 1 - ready * .018 * drop,
    front(ctx) {
      ctx.globalAlpha *= ready;
      line(ctx, white, 1.4, hand, toy, [lerp(hand[0], toy[0], .6) + flick * 4, lerp(hand[1], toy[1], .45)]);
      rounded(ctx, ink, toy[0] - 11, toy[1] - 7, 22, 14, 4);
      rounded(ctx, shade, toy[0] - 9, toy[1] - 6, 18, 12, 3);
      rounded(ctx, color, toy[0] - 7, toy[1] - 6, 15, 11, 3);
      ctx.save();
      ctx.translate(toy[0], toy[1]);
      ctx.rotate(turns * 4);
      box(ctx, white, -5, -1, 10, 2);
      box(ctx, ink, -1, -1, 3, 3);
      ctx.restore();
      paw(ctx, ...hand, -.35 + flick * .25, [151, 181]);
    },
  };
}

function phone(t: number, v: number): SpriteStage {
  const raise = windowOf(t, .04, .20, .83, .98);
  const selfie = v === 2 ? windowOf(t, .36, .51, .70, .83) : 0;
  const x = 132 + selfie * 43;
  const y = 193 - raise * 22 - selfie * 29;
  const flick = Math.sin(t * tau * (v === 1 ? 7 : 4));
  return {
    tilt: .06 * raise - selfie * .13, y: 3 * raise, stretch: 1 - raise * .025,
    front(ctx) {
      ctx.globalAlpha *= raise;
      paw(ctx, x + 12, y + 17, 1.2, [151, 182]);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(.1 + selfie * .35);
      rounded(ctx, ink, -13, -17, 26, 40);
      rounded(ctx, v === 0 ? sky : v === 1 ? plum : mint, -11, -16, 22, 37, 3);
      rounded(ctx, "#536580", -9, -13, 18, 27, 2);
      if (v === 1) {
        for (let i = 0; i < 3; i++) box(ctx, [red, mint, white][i]!, -6 + 4 * (i % 2), -8 + i * 6 + flick * 2, 9, 3);
      } else if (v === 2) {
        rounded(ctx, furLight, -5, -8, 10, 11, 2);
        box(ctx, ink, -2, -3, 4, 3);
        box(ctx, white, -3, 7, 6, 4);
      } else {
        box(ctx, white, -6, -7, 12, 2);
        box(ctx, sky, -6, -2, 9, 2);
        box(ctx, mint, -5, 4, 11, 4);
      }
      box(ctx, ink, -3, 17, 6, 2);
      ctx.restore();
      if (v !== 2) paw(ctx, x - 12 + Math.max(flick, 0) * 7, y + 17 - Math.max(flick, 0) * 7, -.3, [107, 182]);
      if (v === 2 && t > .54 && t < .67) spark(ctx, 207, 123, gold, 8 * Math.sin((t - .54) / .13 * Math.PI));
    },
  };
}

function skate(t: number, v: number, act: PetAct): SpriteStage {
  const ride = windowOf(t, .02, .19, .84, .99);
  const side = act.facing * (1 - 2 * between(t, .44, .56));
  const push = windowOf(t, .08, .20, .26, .38) + windowOf(t, .55, .60, .65, .71);
  const lift = v === 2 ? windowOf(t, .34, .48, .50, .64) : 0;
  const jump = lift * 22;
  const distance = windowOf(t, .11, .46, .54, .92);
  const shift = act.traveling ? 0 : act.facing * distance * 10;
  const tilt = v === 1 ? act.facing * .13 * Math.sin(t * 3 * tau) : side * (.11 * push - .065 * lift);
  const y = -ride * 10 - jump;
  return {
    x: shift, y, tilt: tilt * ride,
    stretch: 1 - .04 * push + .035 * lift,
    back(ctx) {
      ctx.globalAlpha *= ride;
      const wheelY = 236 + y;
      ctx.translate(128 + shift, wheelY);
      ctx.rotate(tilt * ride * .6);
      for (const wheelX of [-25, 25]) {
        rounded(ctx, ink, wheelX - 7, -1, 14, 14);
        rounded(ctx, white, wheelX - 4, 2, 8, 8, 3);
        box(ctx, shade, wheelX - 2, 4, 4, 4);
        ctx.save();
        ctx.translate(wheelX, 6);
        ctx.rotate(act.facing * distance * (3 + v) * tau);
        box(ctx, sky, -1, -3, 2, 5);
        ctx.restore();
      }
      shape(ctx, ink, [[-46, -8], [-40, -8], [-32, -4], [32, -4], [40, -8], [46, -8], [43, 0], [32, 4],
        [-32, 4], [-43, 0]]);
      shape(ctx, [mint, red, gold][v]!, [[-43, -7], [-32, -3], [32, -3], [43, -7], [39, -1], [28, 1], [-28, 1], [-39, -1]]);
      box(ctx, white, -20, -3, 38, 2);
    },
    front(ctx) {
      ctx.save();
      ctx.globalAlpha *= lift;
      if (lift > 0) spark(ctx, 176 + shift, 236, gold, 6 * lift);
      ctx.restore();
      ctx.globalAlpha *= push * ride;
      for (let i = 0; i < 3; i++) box(ctx, i === 0 ? white : shade, 128 + shift - side * (46 + i * 8), 232 - i * 4, 6, 2);
    },
  };
}

function tea(t: number, v: number): SpriteStage {
  const show = windowOf(t, .03, .17, .85, .98);
  const sip = v === 0 ? windowOf(t, .24, .38, .52, .67)
    : v === 1 ? windowOf(t, .47, .55, .63, .76)
    : windowOf(t, .22, .30, .36, .44) + windowOf(t, .49, .59, .66, .75);
  const x = 128 + (1 - sip) * 22;
  const y = 199 - 12 * show - 23 * sip;
  const color = [red, mint, plum][v]!;
  return {
    tilt: -.07 * sip, stretch: 1 - .022 * sip,
    front(ctx) {
      ctx.globalAlpha *= show;
      paw(ctx, x + 18, y + 7, -.65, [152, 184]);
      rounded(ctx, ink, x + 13, y - 2, 15, 17);
      rounded(ctx, fur, x + 16, y + 2, 8, 9, 2);
      rounded(ctx, ink, x - 18, y - 7, 36, 27, 6);
      rounded(ctx, color, x - 16, y - 6, 32, 24, 5);
      box(ctx, ink, x - 13, y - 5, 26, 5);
      box(ctx, ["#af7352", "#718b64", "#895672"][v]!, x - 11, y - 4, 22, 3);
      box(ctx, white, x - 12, y + 1, 4, 13);
      if (v === 1) {
        shape(ctx, white, [[x - 3, y + 10], [x + 5, y + 3], [x + 8, y + 5], [x + 3, y + 12]]);
      } else if (v === 2) {
        for (let i = 0; i < 3; i++) box(ctx, white, x - 3 + i * 5, y + 8 - (i % 2) * 4, 3, 5);
      } else spark(ctx, x + 2, y + 8, white, 5);
      for (let i = 0; i < 3; i++) {
        const w = (t * 3 + i / 3) % 1;
        const blow = v === 1 ? windowOf(t, .23, .29, .41, .47) : 0;
        const steamyX = x + (i - 1) * 9 + Math.sin(w * tau) * 4 + 22 * w * blow;
        ctx.save();
        ctx.globalAlpha *= Math.sin(w * Math.PI) * .7 * (1 - sip);
        rounded(ctx, white, steamyX, y - 11 - w * 25, 4, 9, 2);
        ctx.restore();
      }
    },
  };
}

function explore(t: number, v: number, act: PetAct): SpriteStage {
  const paused = windowOf(t, .33, .40, .58, .67);
  const show = windowOf(t, .10, .24, .73, .90);
  const turn = between(t, .38, .62);
  const side = act.facing * (1 - 2 * turn);
  const handoff = Math.sin(Math.PI * turn);
  const x = 128 + side * (44 + 5 * paused);
  const y = 180 - 15 * paused + 12 * handoff;
  return {
    x: act.traveling ? 0 : act.facing * windowOf(t, .10, .35, .63, .90) * 13, tilt: side * paused * .13,
    back(ctx) {
      if (v !== 1) return;
      ctx.globalAlpha *= .23 * paused * show * Math.abs(side);
      shape(ctx, gold, [[x + 6 * side, y + 1], [x + 46 * side, y - 28], [x + 46 * side, y + 43]]);
    },
    front(ctx) {
      ctx.globalAlpha *= show;
      paw(ctx, x - 7 * side, y + 9, .15 * side);
      ctx.save();
      ctx.globalAlpha *= handoff;
      paw(ctx, x + 9 * act.facing, y + 9, -.28 * act.facing);
      ctx.restore();
      if (v === 0) {
        line(ctx, ink, 7, [x - 8 * side, y + 12], [x, y]);
        rounded(ctx, ink, x - 12, y - 20, 25, 25, 8);
        rounded(ctx, sky, x - 9, y - 17, 19, 19, 6);
        rounded(ctx, "#7ca6ba", x - 5, y - 12, 11, 11, 4);
        box(ctx, white, x - 6, y - 14, 5, 3);
      } else if (v === 1) {
        rounded(ctx, ink, x - 11, y - 5, 22, 13);
        box(ctx, sky, x - 7 - 2 * side, y - 2, 13, 7);
        box(ctx, gold, x - 2 + 8 * side, y - 5, 5, 12);
      } else {
        rounded(ctx, ink, x - 10, y - 12, 21, 21, 7);
        rounded(ctx, white, x - 7, y - 9, 15, 15, 5);
        shape(ctx, red, [[x - 5, y + 4], [x, y - 2], [x + 6, y - 6], [x + 2, y + 1]]);
        box(ctx, ink, x - 1, y - 2, 3, 3);
      }
    },
  };
}

function book(t: number, v: number): SpriteStage {
  const show = windowOf(t, .04, .20, .83, .98);
  const turn = windowOf(t, .37, .49, .57, .70);
  const x = 128;
  const y = 204 - 16 * show;
  return {
    y: show * 4, tilt: show * .035 * Math.sin(t * tau * 2), stretch: 1 - .041 * show,
    front(ctx) {
      ctx.globalAlpha *= show;
      shape(ctx, ink, [[x - 43, y - 20], [x - 11, y - 22], [x, y - 17], [x + 11, y - 22], [x + 43, y - 20],
        [x + 39, y + 17], [x + 9, y + 18], [x, y + 23], [x - 9, y + 18], [x - 39, y + 17]]);
      shape(ctx, white, [[x - 39, y - 18], [x - 12, y - 19], [x - 2, y - 14], [x - 2, y + 17],
        [x - 12, y + 13], [x - 35, y + 14]]);
      shape(ctx, "#ebdbc8", [[x + 2, y - 14], [x + 12, y - 19], [x + 39, y - 18], [x + 35, y + 14],
        [x + 12, y + 13], [x + 2, y + 17]]);
      if (v === 2) {
        line(ctx, "#70918d", 3, [x - 32, y + 6], [x - 8, y - 8], [x - 31, y - 10]);
        line(ctx, "#70918d", 3, [x + 5, y - 7], [x + 31, y + 3], [x + 22, y - 12]);
        spark(ctx, x + 23, y + 2, red, 6);
      } else {
        for (let i = 0; i < 4; i++) {
          box(ctx, "#a1939d", x - 32, y - 12 + 6 * i, 17 + (i % 2) * 6, 2);
          box(ctx, "#b1a0a5", x + 8, y - 12 + 6 * i, v === 1 ? 4 + 16 * between(t, .29 + i * .06, .43 + i * .06) : 16, 2);
        }
      }
      if (v === 0 && turn > 0) {
        shape(ctx, "#fff8e9", [[x, y - 15], [x + 32 * (1 - turn * 2), y - 17 - 21 * turn],
          [x + 33 * (1 - turn * 2), y + 10 - 10 * turn], [x, y + 16]]);
      }
      paw(ctx, x - 37, y + 11, .33);
      if (v === 1) {
        const penX = x + 12 + 10 * Math.sin(t * tau * 5);
        line(ctx, plum, 5, [penX, y + 4], [penX + 21, y - 18]);
        paw(ctx, penX + 17, y - 12, -.4, [151, 182]);
      } else {
        paw(ctx, x + 36 - 29 * (v === 0 ? turn : 0), y + 10 - 24 * (v === 0 ? turn : 0), -.45);
      }
    },
  };
}

function plane(t: number, v: number): SpriteStage {
  const show = windowOf(t, .04, .19, .85, .98);
  const throwProgress = between(t, [.39, .31, .46][v]!, .91);
  const swing = windowOf(t, .20, .37, .46, .62);
  const flight = clamp((t - [.39, .31, .46][v]!) / .47);
  const x = 154 + 54 * Math.sin(throwProgress * (v === 1 ? tau : Math.PI / 2));
  const y = 178 - 103 * throwProgress - 41 * Math.sin(Math.PI * flight);
  return {
    tilt: .17 * swing, stretch: 1 + .038 * swing,
    front(ctx) {
      ctx.globalAlpha *= show * (1 - between(t, .75, .96));
      const color = [white, sky, mint][v]!;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-.30 - .9 * Math.sin(Math.PI * flight) + (v === 1 ? flight * .85 : 0));
      shape(ctx, ink, [[-22, -9], [24, -2], [-3, 16], [-7, 7], [-19, 5]]);
      shape(ctx, color, [[-19, -7], [21, -2], [-5, 6]]);
      shape(ctx, "#a7adc8", [[-5, 6], [21, -2], [-4, 13]]);
      ctx.restore();
      const release = between(flight, .08, .30);
      const follow = swing * (1 - release);
      ctx.save();
      ctx.globalAlpha *= 1 - release;
      paw(ctx, 149 + 19 * follow, 184 - 22 * follow, -.43 * follow, [149, 183]);
      ctx.restore();
      ctx.globalAlpha *= between(flight, .08, .22);
      for (let i = 0; i < 3; i++) spark(ctx, x - 23 - i * 7, y + 11 + i * 5, color, 3 - i * .65);
    },
  };
}

function garden(t: number, v: number): SpriteStage {
  const show = windowOf(t, .04, .18, .87, .99);
  const water = windowOf(t, .25, .39, .63, .76);
  const growth = between(t, .45, .73);
  const height = 8 + 34 * growth;
  const x = 182;
  const y = 220;
  const wind = Math.sin(t * tau * 2) * growth * 4;
  return {
    tilt: .12 * water, stretch: 1 - .05 * water,
    front(ctx) {
      ctx.globalAlpha *= show;
      line(ctx, "#769677", 4, [x, y], [x + wind, y - height], [x + 3, y - height / 2]);
      ctx.save();
      ctx.globalAlpha *= between(growth, .20, .45);
      if (growth > .20) {
        shape(ctx, mint, [[x, y - 15], [x - 14, y - 20], [x - 9, y - 23], [x + 1, y - 20]]);
        shape(ctx, "#9acaa9", [[x + 1, y - 22], [x + 12, y - 28], [x + 13, y - 23]]);
      }
      ctx.restore();
      ctx.save();
      ctx.globalAlpha *= between(growth, v === 0 ? .50 : .65, .97);
      if (v !== 0) {
        const crown = v === 1 ? red : gold;
        rounded(ctx, crown, x + wind - 10, y - height - 7, 20, 14, 5);
        rounded(ctx, white, x + wind - 4, y - height - 4, 8, 8, 3);
        if (v === 2) {
          const buzz = t * tau * 3;
          const bx = x + 13 + Math.cos(buzz) * 12;
          const by = y - height - 12 + Math.sin(buzz) * 8;
          rounded(ctx, gold, bx - 4, by - 2, 8, 5, 2);
          box(ctx, ink, bx, by - 2, 2, 5);
          box(ctx, white, bx - 1, by - 4 - 2 * Math.abs(Math.sin(buzz * 7)), 4, 3);
        }
      } else {
        shape(ctx, mint, [[x + wind, y - height], [x + wind - 12, y - height - 7], [x + wind - 8, y - height - 11],
          [x + wind + 3, y - height - 4]]);
      }
      ctx.restore();
      rounded(ctx, ink, x - 19, y - 4, 38, 26, 5);
      shape(ctx, ["#bd8b83", "#aa8abf", "#83aab3"][v]!, [[x - 17, y], [x + 17, y], [x + 11, y + 19], [x - 11, y + 19]]);
      box(ctx, white, x - 14, y, 28, 2);
      ctx.globalAlpha *= between(water, 0, .28);
      const canX = 134 + 9 * water;
      const canY = 189 - 9 * water;
      rounded(ctx, ink, canX - 11, canY - 5, 29, 21);
      rounded(ctx, sky, canX - 9, canY - 5, 24, 18);
      line(ctx, ink, 7, [canX + 5, canY + 9], [canX + 26, canY + 1]);
      line(ctx, mint, 4, [canX + 5, canY + 9], [canX + 26, canY + 1]);
      paw(ctx, canX - 8, canY + 8, -.3, [117, 184]);
      for (let i = 0; i < 4; i++) {
        const drop = (t * 8 + i / 4) % 1;
        box(ctx, i % 2 ? sky : white, canX + 27 + drop * 9, canY + 5 + drop * drop * 29, 3, 4);
      }
    },
  };
}

function stretch(t: number, v: number): SpriteStage {
  const reach = keys(t, [[0, 0], [.12, -.25], [.35, 1], [.54, .82], [.70, .44], [.82, .64], [1, 0]]);
  const exhale = windowOf(t, .46, .55, .69, .81);
  const twist = (v === 1 ? -1 : 1) * .185 * reach;
  return {
    y: -3 * reach, stretch: 1 + .075 * reach, tilt: v === 2 ? .03 * reach : twist,
    front(ctx) {
      if (reach <= .04) return;
      ctx.globalAlpha *= ease(reach * 3);
      if (v === 2) {
        paw(ctx, 116, 178 - 32 * reach, .33, [105, 181]);
        paw(ctx, 147, 177 - 29 * reach, -.52, [149, 182]);
        if (exhale > .1) spark(ctx, 190, 132 - exhale * 11, sky, exhale * 8);
      } else {
        const dir = v === 1 ? -1 : 1;
        mirror(ctx, dir, () => {
          paw(ctx, 151 + 21 * reach, 177 - 53 * reach, -1.02, [150, 178]);
          paw(ctx, 108 - 16 * reach, 179 - (v === 1 ? 44 : 27) * reach, .95, [108, 182]);
        });
      }
    },
  };
}

export function directPetAct(act: PetAct, progress: number): SpriteStage {
  const v = act.variant;
  switch (act.name) {
    case "yoyo": return yoyo(progress, v);
    case "phone": return phone(progress, v);
    case "skate": return skate(progress, v, act);
    case "tea": return tea(progress, v);
    case "explore": return explore(progress, v, act);
    case "book": return book(progress, v);
    case "plane": return plane(progress, v);
    case "garden": return garden(progress, v);
    case "stretch": return stretch(progress, v);
  }
}
