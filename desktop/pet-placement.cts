import type { Point, Rectangle } from "electron";
import type { PetAct } from "./pet-contract.cjs";

export function parsePetPosition(value: unknown): Point | undefined {
  if (!value || typeof value !== "object") return;
  const { x, y } = value as Partial<Point>;
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return;
  return { x: x!, y: y! };
}

export function clampPetPosition(point: Point, area: Rectangle, size: Pick<Rectangle, "width" | "height">): Point {
  return {
    x: Math.max(area.x, Math.min(point.x, area.x + area.width - size.width)),
    y: Math.max(area.y, Math.min(point.y, area.y + area.height - size.height)),
  };
}

function smooth(t: number): number {
  const n = Math.min(1, Math.max(0, t));
  return n * n * (3 - 2 * n);
}

export function planPetTrip(start: Rectangle, area: Rectangle, act: Pick<PetAct, "name" | "variant">) {
  const origin = clampPetPosition(start, area, start);
  const left = origin.x - area.x;
  const right = area.x + area.width - origin.x - start.width;
  const facing = (right >= left ? 1 : -1) as -1 | 1;
  const distance = Math.min(Math.max(0, left, right), start.width * (act.name === "skate" ? 1.65 : 1.15));
  const canTravel = distance >= 20;
  const departEnd = act.name === "skate" ? .46 : .34;
  const returnStart = act.name === "skate" ? .54 : .63;
  const drop = Math.min(28, start.width * .15);
  const down = area.y + area.height - origin.y - start.height >= drop;
  return {
    facing, canTravel,
    point(progress: number): Point {
      if (!canTravel) return origin;
      const out = smooth((progress - .11) / (departEnd - .11));
      const back = smooth((progress - returnStart) / (.92 - returnStart));
      const displacement = out * (1 - back);
      const bend = act.variant === 0 ? 0 : (down ? 1 : -1) * drop * Math.sin(Math.PI * displacement);
      return clampPetPosition({
        x: Math.round(origin.x + facing * distance * displacement),
        y: Math.round(origin.y + bend),
      }, area, start);
    },
  };
}
