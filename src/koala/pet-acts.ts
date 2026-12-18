import catalog from "../../desktop/pet-acts.json" with { type: "json" };
import type { PetActName } from "../../desktop/pet-contract.cjs";

export const petActs = Object.keys(catalog) as PetActName[];
export const petActSeconds = (name: PetActName) => catalog[name].duration / 1000;

export function ease(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

export function travelFacing(progress: number, facing: -1 | 1): -1 | 1 {
  return progress < .5 ? facing : facing === 1 ? -1 : 1;
}

export function nextPetAct(index: number) {
  return { name: petActs[index % petActs.length]!, variant: (Math.floor(index / petActs.length) % 3) as 0 | 1 | 2 };
}
