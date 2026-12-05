import { expect, test } from "@playwright/test";
import { KoalaAnimator } from "../src/koala/animator";
import { clipDuration, frameAt, type ClipName } from "../src/koala/atlas";
import type { KoalaSprite } from "../src/koala/sprite";

function controlledAnimator() {
  const sprite = {
    clip: "idle" as ClipName,
    time: 0,
    get frame() { return frameAt(this.clip, this.time); },
    get finished() { return this.time >= clipDuration(this.clip); },
    play(clip: ClipName) { this.clip = clip; this.time = 0; },
    advance(dt: number) { this.time += dt; },
    draw() {},
  };
  return { sprite, animator: new KoalaAnimator(sprite as unknown as KoalaSprite, { driven: true, interludes: true }) };
}

test("idle and held extras roll once at a full loop boundary", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  const random = Math.random;
  Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: { dataset: {} } } });
  try {
    let rolls = 0;
    Math.random = () => { rolls++; return 0; };
    const idle = controlledAnimator();
    for (let i = 0; i < 47; i++) idle.animator.step(0.125);
    expect(rolls).toBe(0);
    idle.animator.step(0.125);
    expect(rolls).toBe(1);
    expect(idle.sprite.clip).toBe("idle-blink");

    const held = controlledAnimator();
    held.animator.params.held = true;
    held.animator.step(0);
    for (let i = 0; i < 31; i++) held.animator.step(0.125);
    expect(rolls).toBe(1);
    expect(held.sprite.clip).toBe("grabbed");
    held.animator.step(0.125);
    expect(rolls).toBe(2);
    expect(held.sprite.clip).toBe("grabbed-struggle");
    for (let i = 0; i < 64; i++) held.animator.step(0.125);
    expect(rolls).toBe(2);
    expect(held.sprite.clip).toBe("grabbed");
  } finally {
    Math.random = random;
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

