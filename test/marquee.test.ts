import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { marquee, type MarqueeFrame } from "../src/client/marquee.ts";

function position(frame: MarqueeFrame): number {
  const x = /translateX\((-?[\d.]+)px\)/u.exec(frame.transform)?.[1];
  assert.notEqual(x, undefined);
  return Number(x);
}

describe("marquee", () => {
  it("does not move text that fits or has no space to display", () => {
    assert.equal(marquee(400, 400), undefined);
    assert.equal(marquee(400, 380), undefined);
    assert.equal(marquee(0, 380), undefined);
  });

  it("holds at the origin, then wraps from edge to edge without another hold", () => {
    const width = 240.25;
    const text = 900.5;
    const plan = marquee(width, text);
    assert.ok(plan);
    const [start, depart, exit, enter, returned] = plan.frames;
    assert.ok(start && depart && exit && enter && returned);
    assert.deepEqual(plan.frames.map(position), [0, 0, -text, width, 0]);

    const time = (frame: MarqueeFrame): number => frame.offset * plan.duration;
    assert.equal(time(start), 0);
    assert.ok(Math.abs(time(depart) - 900) < 1);
    assert.equal(time(exit), time(enter));
    assert.equal(time(returned), plan.duration);

    const pixelsPerSecond = (a: MarqueeFrame, b: MarqueeFrame): number =>
      ((position(a) - position(b)) / (time(b) - time(a))) * 1000;
    assert.ok(Math.abs(pixelsPerSecond(depart, exit) - 34) < 0.01);
    assert.ok(Math.abs(pixelsPerSecond(enter, returned) - 34) < 0.01);
  });
});
