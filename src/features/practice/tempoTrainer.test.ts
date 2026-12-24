import { describe, expect, it } from "vitest";
import { isClean, nextSpeed, SPEEDS, TempoTrainer } from "./tempoTrainer";
import { isTrainerRange } from "./useTempoTrainer";

const whole = { whole: true, checked: false, speed: 0.6, top: 1 };
const checked = { ...whole, checked: true };

describe("speeds", () => {
  it("go from half to a quarter over, 5 % apart", () => {
    expect(SPEEDS).toHaveLength(16);
    expect(SPEEDS[0]).toBe(0.5);
    expect(SPEEDS).toContain(0.55);
    expect(SPEEDS).toContain(1.15);
    expect(SPEEDS.at(-1)).toBe(1.25);
  });

  it("go up a step at a time and stop at the top", () => {
    expect(nextSpeed(0.6, 1)).toBe(0.65);
    expect(nextSpeed(0.95, 1)).toBe(1);
    expect(nextSpeed(1, 1)).toBe(1);
    expect(nextSpeed(1.1, 1)).toBe(1.1);
    expect(nextSpeed(1.25, 1.25)).toBe(1.25);
  });

  it("are read back only as a range that goes up", () => {
    expect(isTrainerRange({ from: 0.6, to: 0.9 })).toEqual({ from: 0.6, to: 0.9 });
    for (const damaged of [null, 3, {}, { from: 0.9, to: 0.6 }, { from: 0.6, to: 0.6 }, { from: 0.61, to: 1 }, { from: "0.6", to: 1 }]) {
      expect(isTrainerRange(damaged)).toBeUndefined();
    }
  });
});

describe("tempo trainer", () => {
  it("goes up after every whole round when nothing is checked", () => {
    const trainer = new TempoTrainer();
    expect(trainer.endRound(whole)).toBe(0.65);
    expect(trainer.endRound({ ...whole, whole: false })).toBe(0.6);
    expect(trainer.endRound({ ...whole, speed: 1 })).toBe(1);
  });

  it("counts a round as clean from nine notes in ten", () => {
    expect(isClean({ hits: 9, total: 10 })).toBe(true);
    expect(isClean({ hits: 8, total: 10 })).toBe(false);
    expect(isClean({ hits: 8, total: 8 })).toBe(true);
    expect(isClean({ hits: 7, total: 8 })).toBe(false);
    expect(isClean({ hits: 0, total: 0 })).toBe(false);
  });

  it("goes up at once when the round is known to be clean by its end", () => {
    const trainer = new TempoTrainer();
    trainer.checkRound({ pass: 1, hits: 0, total: 4, ended: false });
    trainer.checkRound({ pass: 1, hits: 4, total: 4, ended: false });
    expect(trainer.endRound(checked)).toBe(0.65);
    expect(trainer.lastRound).toMatchObject({ hits: 4, total: 4 });
    // The final word on that round does not raise it again.
    trainer.checkRound({ pass: 2, hits: 0, total: 4, ended: false });
    trainer.checkRound({ pass: 1, hits: 4, total: 4, ended: true });
    expect(trainer.raisesNext).toBe(false);
    expect(trainer.endRound({ ...checked, speed: 0.65 })).toBe(0.65);
  });

  it("goes up a round later when the last note is judged after the end", () => {
    const trainer = new TempoTrainer();
    trainer.checkRound({ pass: 1, hits: 3, total: 4, ended: false });
    expect(trainer.endRound(checked)).toBe(0.6);
    trainer.checkRound({ pass: 2, hits: 0, total: 4, ended: false });
    trainer.checkRound({ pass: 1, hits: 4, total: 4, ended: true });
    expect(trainer.raisesNext).toBe(true);
    // One step for it, however the round in between was played.
    trainer.checkRound({ pass: 2, hits: 4, total: 4, ended: false });
    expect(trainer.endRound(checked)).toBe(0.65);
    expect(trainer.raisesNext).toBe(false);
  });

  it("stays at the speed after a round with mistakes, or one not heard", () => {
    const trainer = new TempoTrainer();
    trainer.checkRound({ pass: 1, hits: 2, total: 4, ended: false });
    expect(trainer.endRound(checked)).toBe(0.6);
    trainer.checkRound({ pass: 2, hits: 0, total: 4, ended: false });
    trainer.checkRound({ pass: 1, hits: 2, total: 4, ended: true });
    expect(trainer.lastRound).toMatchObject({ hits: 2, total: 4 });
    expect(trainer.endRound(checked)).toBe(0.6);
    // The check was turned on in the middle of a round.
    expect(new TempoTrainer().endRound(checked)).toBe(0.6);
  });

  it("keeps to the round that plays when news of the one before comes late", () => {
    const trainer = new TempoTrainer();
    trainer.checkRound({ pass: 1, hits: 4, total: 4, ended: false });
    trainer.endRound(checked);
    trainer.checkRound({ pass: 2, hits: 0, total: 4, ended: false });
    trainer.checkRound({ pass: 1, hits: 4, total: 4, ended: false });
    expect(trainer.endRound({ ...checked, speed: 0.65 })).toBe(0.65);
  });
});
