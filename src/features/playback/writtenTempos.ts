import type { model } from "@coderline/alphatab";

/**
 * Has every measure of a score state the tempo written for it. alphaTab sets a tempo only where
 * it changes, so back at a repeat start, or after a jump, the last one played would stay.
 */
export function stateWrittenTempos(score: model.Score, createAutomation: () => model.Automation) {
  let bpm = score.tempo;
  for (const { tempoAutomations } of score.masterBars) {
    if (!tempoAutomations.some(({ ratioPosition }) => ratioPosition <= 0)) {
      const automation = createAutomation();
      automation.value = bpm;
      automation.isVisible = false;
      tempoAutomations.unshift(automation);
    }
    bpm = tempoAutomations.reduce((last, next) => (next.ratioPosition >= last.ratioPosition ? next : last)).value;
  }
}
