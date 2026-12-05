// Navigation of the Worlds screen as a small state machine, so taps, results buttons and the map animation can't race:
// one transition at a time, the stage card only after the map has moved, a game only after Start on an open stage.
import { isUnlocked, nextAfter } from './worlds.js';

export const initialNav = (worldId) => ({ mode: 'map', worldId, picked: null, run: null, trans: null, attempts: 0 });

export function navReduce(s, a) {
  switch (a.type) {
    case 'SWITCH_WORLD':
      if (s.mode === 'transition' || s.mode === 'playing') return s;
      return { ...s, worldId: a.worldId, picked: null, mode: 'map' };
    case 'TAP_NODE':
      if (s.mode === 'transition' || s.mode === 'playing') return s;
      return { ...s, picked: a.stageNo, mode: 'card' };
    case 'CLOSE_CARD':
      if (s.mode !== 'card') return s;
      return { ...s, picked: null, mode: 'map' };
    case 'START': {
      if (s.mode !== 'card' || s.picked == null || !isUnlocked(a.progress, s.worldId, s.picked)) return s;
      const attempts = s.attempts + 1;
      return { ...s, mode: 'playing', attempts, run: { worldId: s.worldId, stageNo: s.picked, attempt: attempts } };
    }
    case 'RETRY': { // same stage, from the beginning, as a fresh game
      if (s.mode !== 'playing' || !s.run) return s;
      const attempts = s.attempts + 1;
      return { ...s, attempts, run: { ...s.run, attempt: attempts } };
    }
    case 'TO_MAP':
      if (s.mode !== 'playing') return s;
      return { ...s, mode: 'map', run: null, picked: null, worldId: s.run?.worldId || s.worldId };
    case 'NEXT': {
      if (s.mode !== 'playing' || !s.run) return s;
      const to = nextAfter(a.progress, s.run.worldId, s.run.stageNo);
      if (!to) return { ...s, mode: 'map', run: null, picked: null, worldId: s.run.worldId };
      return { ...s, mode: 'transition', run: null, picked: null, worldId: to.worldId, trans: { from: { worldId: s.run.worldId, stageNo: s.run.stageNo }, to } };
    }
    case 'TRANSITION_DONE':
      if (s.mode !== 'transition' || !s.trans) return s;
      return { ...s, mode: 'card', picked: s.trans.to.stageNo, worldId: s.trans.to.worldId, trans: null };
    default:
      return s;
  }
}
