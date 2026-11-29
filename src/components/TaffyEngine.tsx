import { useEffect, useState } from 'react';
import type { ArmatureState } from '../types/rig';

const targets = ['fingerTipR', 'lip', 'thumbTipL', 'footR', 'fingerTipL', 'lumbar', 'thumbTipR', 'toeL'] as const;
const key = 'taffy-bugs-v1';
type Finding = { target: string; reason: string; cycle: number; frame: number; cursor: number[]; start: ArmatureState; actual: ArmatureState };

export function TaffyEngine({ readPose }: { readPose: () => ArmatureState }) {
  const [running, setRunning] = useState(() => new URLSearchParams(location.search).has('taffy') || import.meta.env.VITE_TAFFY === '1');
  const [status, setStatus] = useState('');
  const [bugs, setBugs] = useState<Finding[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(saved) ? saved.slice(-48) : []; }
    catch { return []; }
  });
  useEffect(() => {
    if (!running) return;
    let cycle = 0, frame = 0, timer = 0, held = false, moved = false;
    let x = 0, y = 0, dx = 0, dy = 0, cx = 0, cy = 0;
    let start: ArmatureState;
    let canvas: SVGSVGElement;
    const send = (type: string, el: Element) => el.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 12345, pointerType: 'mouse', isPrimary: true,
      clientX: cx, clientY: cy, button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    }));
    const issue = (reason: string) => {
      const entry = { target: targets[cycle % targets.length], reason, cycle, frame, cursor: [cx, cy], start, actual: structuredClone(readPose()) };
      setBugs(old => {
        if (old.some(b => b.target === entry.target && b.reason === reason)) return old;
        const next = [...old.slice(-47), entry];
        try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* available for download in memory */ }
        return next;
      });
    };
    function tick() {
      const id = targets[cycle % targets.length];
      let delay = 1000 / 24;
      if (frame === 0) {
        canvas = document.querySelector('[data-world-canvas]')!;
        const rect = canvas?.querySelector('[data-joint-dot="' + id + '"]')?.getBoundingClientRect();
        if (!rect || !rect.width) { timer = window.setTimeout(tick, 250); return; }
        cx = x = rect.x + rect.width / 2;
        cy = y = rect.y + rect.height / 2;
        const bounds = canvas.getBoundingClientRect();
        const angle = cycle * 2.39996 + 0.7;
        const range = id.startsWith('finger') ? bounds.width * 0.42 : 85;
        dx = Math.max(bounds.left + 4, Math.min(bounds.right - 4, x + Math.cos(angle) * range)) - x;
        dy = Math.max(bounds.top + 4, Math.min(bounds.bottom - 4, y + Math.sin(angle) * range)) - y;
        start = structuredClone(readPose());
        moved = false;
        send('pointerdown', document.elementFromPoint(x, y) || canvas);
        held = true;
        setStatus(id);
      } else if (frame <= 30) {
        const t = (1 - Math.cos(Math.PI * frame / 30)) / 2;
        cx = x + dx * t;
        cy = y + dy * t;
        send('pointermove', canvas);
        const pose = readPose();
        if (Object.values(pose.joints).some(j => !Number.isFinite(j.localAngle)) || !Number.isFinite(pose.rootX + pose.rootY)) issue('Non-finite pose');
        moved ||= JSON.stringify(pose) !== JSON.stringify(start);
        if (frame >= 4 && !document.querySelector('[data-is-posing="true"]')) issue('Drag lost before release');
        if (id.startsWith('thumb') && Object.entries(pose.joints).some(([joint, state]) => joint !== id.replace('Tip', '') && state.localAngle !== start.joints[joint as keyof typeof start.joints].localAngle)) issue('Thumb rotated another joint');
      } else if (frame === 31) {
        if (!moved) issue('Drag produced no pose change');
        send('pointerup', canvas);
        held = false;
        delay = 1500;
      } else {
        if (document.querySelector('[data-is-posing="true"]')) issue('Drag remained active after release');
        cycle++;
        frame = -1;
      }
      frame++;
      timer = window.setTimeout(tick, delay);
    }
    timer = window.setTimeout(tick, 600);
    return () => { clearTimeout(timer); if (held) send('pointercancel', canvas); };
  }, [running, readPose]);
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(bugs, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'taffy-bugs.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }
  return <div className="fixed bottom-1 left-1 z-30 flex gap-2 bg-white/90 px-2 text-xs text-black">
    <button aria-pressed={running} onClick={() => setRunning(!running)}>TAFFY ENGINE {running ? '· ' + status : '· off'}</button>
    {bugs.length > 0 && <button onClick={download}>{bugs.length} findings ↓</button>}
  </div>;
}
