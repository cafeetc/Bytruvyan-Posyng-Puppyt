import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { PoseEngine } from '../engine/PoseEngine';
import { PuppetSession } from './PuppetSession';
import { editableTarget } from './geometry';

declare global {
  interface Window {
    render_game_to_text?: () => string;
    advanceTime?: (ms: number) => void;
  }
}
export function usePuppetSession(engine: PoseEngine) {
  const ref = useRef<PuppetSession | null>(null);
  if (!ref.current) ref.current = new PuppetSession(engine);
  const session = ref.current;
  useSyncExternalStore(session.subscribe, session.getVersion, session.getVersion);
  const animating = session.animating;
  useEffect(() => {
    if (!animating) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      // Tab suspension is not an enormous physics step; authored events remain ordered.
      session.tick(Math.min(50, now - last)); last = now;
      if (session.animating) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [session, animating]);
  useEffect(() => {
    const render = () => JSON.stringify(session.describe());
    const advance = (ms: number) => { for (let elapsed = 0; elapsed < ms; elapsed += 1000 / 24) session.tick(Math.min(1000 / 24, ms - elapsed)); };
    window.render_game_to_text = render; window.advanceTime = advance;
    const key = (event: KeyboardEvent) => {
      if (editableTarget(event.target) || event.repeat) return;
      if (event.code === 'Space' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault(); event.stopImmediatePropagation(); session.space();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault(); event.stopImmediatePropagation();
        if (event.shiftKey) session.redoPose(); else session.undoPose();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); if (window.render_game_to_text === render) delete window.render_game_to_text; if (window.advanceTime === advance) delete window.advanceTime; };
  }, [session]);
  useEffect(() => { if (new URLSearchParams(location.search).get('intro') === '1') session.startJourney(); }, [session]);
  return session;
}
