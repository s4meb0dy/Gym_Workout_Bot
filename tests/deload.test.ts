import { describe, expect, it } from "vitest";
import { countWeeksInARow, type WeekLoad } from "../src/services/deload.service";

const w = (sessions: number[], sets = 80): WeekLoad[] => sessions.map((s) => ({ sessions: s, sets: s * (sets / 4) }));

describe("countWeeksInARow", () => {
  it("counts full weeks since the last light week", () => {
    expect(countWeeksInARow(w([4, 4, 2, 4, 3, 4, 4]))).toBe(4);
  });

  it("treats a missed week as a break", () => {
    expect(countWeeksInARow(w([4, 4, 4, 0, 4]))).toBe(1);
  });

  it("never counts empty weeks without a regular routine", () => {
    expect(countWeeksInARow(w([0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0]))).toBe(0);
  });

  it("counts every week when there was no break", () => {
    expect(countWeeksInARow(w([4, 4, 3, 4, 4, 4, 3, 4]))).toBe(8);
  });

  it("treats a week with all sessions but ~2/3 of the sets as a deload", () => {
    const weeks: WeekLoad[] = [
      { sessions: 4, sets: 78 },
      { sessions: 4, sets: 52 },
      { sessions: 4, sets: 79 },
      { sessions: 4, sets: 76 },
    ];
    expect(countWeeksInARow(weeks, 80)).toBe(2);
  });

  it("does not reset the streak when one session was skipped", () => {
    const weeks: WeekLoad[] = [
      { sessions: 4, sets: 78 },
      { sessions: 3, sets: 61 },
      { sessions: 4, sets: 79 },
    ];
    expect(countWeeksInARow(weeks, 80)).toBe(3);
  });
});
