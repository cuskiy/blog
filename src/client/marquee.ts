const SPEED = 34; // CSS pixels per second, in both moving segments
const HOLD = 900; // milliseconds at the original position, once per loop

export interface MarqueeFrame {
  transform: string;
  offset: number;
  [property: string]: string | number;
}

interface Marquee {
  frames: MarqueeFrame[];
  duration: number;
}

/** The timeline of one pass, from the measured width of the box and of the text. */
export function marquee(width: number, text: number): Marquee | undefined {
  if (width <= 0 || text <= width) {
    return undefined;
  }

  const leave = HOLD + (text / SPEED) * 1000;
  const duration = leave + (width / SPEED) * 1000;
  const move = (x: number, offset: number): MarqueeFrame => ({
    transform: `translateX(${String(x)}px)`,
    offset,
  });

  // Both endpoints are outside the clip. Sharing an offset makes the wrap instantaneous.
  const wrap = leave / duration;
  return {
    duration,
    frames: [move(0, 0), move(0, HOLD / duration), move(-text, wrap), move(width, wrap), move(0, 1)],
  };
}
