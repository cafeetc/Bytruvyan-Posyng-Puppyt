import { useEffect, useState } from 'react';
import type { ArmatureState } from '../types/rig';

const attributes = ['data-joint-dot', 'data-joint-id', 'data-arm-swivel-dot', 'data-hip-toggle-dot',
  'data-neck-collar-magnet', 'data-shoulder-swivel-magnet', 'data-torso-ik-handle',
  'data-pressure-plate', 'data-hip-bridge-control', 'data-world-canvas'];
const selector = attributes.map(name => '[' + name + ']').join(',');
const samples = [0.5, 0.25, 0.75, 0.08, 0.92];

function hitPoint(element: Element, canvas: Element) {
  const rect = element.getBoundingClientRect();
  const bounds = canvas.getBoundingClientRect();
  const left = Math.max(rect.left, bounds.left, 0), right = Math.min(rect.right, bounds.right, innerWidth);
  const top = Math.max(rect.top, bounds.top, 0), bottom = Math.min(rect.bottom, bounds.bottom, innerHeight);
  if (right < left || bottom < top) return;
  for (const u of samples) for (const v of samples) {
    const x = left + (right - left) * u, y = top + (bottom - top) * v;
    const hit = document.elementFromPoint(x, y);
    if (hit?.closest(selector) === element) return { x, y, hit };
  }
}
const key = 'taffy-bugs-v1';
type Finding = { target: string; reason: string; cycle: number; frame: number; cursor: number[]; start: ArmatureState; actual: ArmatureState };

export function TaffyEngine({ readPose }: { readPose: () => ArmatureState }) {
  const [running, setRunning] = useState(() => new URLSearchParams(location.search).get('taffy') === '1');
  const [archiveError, setArchiveError] = useState(false);
  const [status, setStatus] = useState('');
  const [bugs, setBugs] = useState<Finding[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(saved) ? saved.slice(-48) : []; }
    catch { return []; }
  });
  useEffect(() => {
    if (!running) return;
    const runId = crypto.randomUUID();
    let cycle = 0, frame = 0, timer = 0, held = false, moved = false;
    let x = 0, y = 0, dx = 0, dy = 0, cx = 0, cy = 0;
    let id = '', joint = '', kind = '', stalled = 0, stallDistance = 0;
    let previous: ArmatureState, start: ArmatureState;
    const reported = new Set<string>();
    let priorPressure = 0;
    let userPointer: number | null = null;
    let resumeAfter = 0;
    const yieldCanvas = (event: PointerEvent) => {
      if (!event.isTrusted || !(event.target instanceof Element) ||
          !event.target.closest('[data-world-canvas]')) return;
      if (event.type === 'pointerdown') userPointer = event.pointerId;
      resumeAfter = performance.now() + 1800;
      if (held) send('pointercancel', canvas);
      held = false;
      if (frame !== 0) cycle++;
      frame = 0;
    };
    const releaseUser = (event: PointerEvent) => {
      if (event.isTrusted && userPointer === event.pointerId) {
        userPointer = null;
        resumeAfter = performance.now() + 1800;
      }
    };
    const blur = () => { userPointer = null; };
    const pressure = () => {
      const node = canvas.querySelector('[data-joint-dot="swivelR"]') || canvas.querySelector('[data-joint-dot]');
      return Math.max(...['data-shoulder-swivel-pressure', 'data-neck-collar-pressure', 'data-collar-resistance']
        .map(attr => Number(node?.getAttribute(attr) || 0)));
    };
    let canvas: SVGSVGElement;
    const send = (type: string, el: Element) => el.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 12345, pointerType: 'mouse', isPrimary: true,
      clientX: cx, clientY: cy, button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    }));
    const issue = (reason: string, measurements?: Record<string, number>) => {
      if (reported.has(reason)) return;
      reported.add(reason);
      const entry = { version: 1, time: new Date().toISOString(), runId, startCursor: [x, y], targetCursor: [x + dx, y + dy], previous, target: id, measurements, reason, cycle, frame, cursor: [cx, cy], start, actual: structuredClone(readPose()) };
      if (import.meta.env.DEV) {
        void fetch('/api/taffy/findings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry), keepalive: true }).then(response => {
          if (!response.ok) setArchiveError(true);
        }).catch(() => setArchiveError(true));
      }
      setBugs(old => {
        if (old.some(b => b.target === entry.target && b.reason === reason)) return old;
        const next = [...old.slice(-47), entry];
        try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* available for download in memory */ }
        return next;
      });
    };
    function tick() {
      if (userPointer !== null || performance.now() < resumeAfter) { timer = window.setTimeout(tick, 100); return; }
      let delay = 1000 / 24;
      if (frame === 0) {
        canvas = document.querySelector('[data-world-canvas]')!;
        if (!canvas) { timer = window.setTimeout(tick, 250); return; }
        const controls = [...canvas.querySelectorAll(selector), canvas];
        const element = controls[cycle % controls.length];
        const point = hitPoint(element, canvas);
        if (!point) { cycle++; timer = window.setTimeout(tick, 40); return; }
        kind = attributes.find(attr => element.hasAttribute(attr))!;
        joint = element.getAttribute(kind) || '';
        id = kind.slice(5) + '/' + joint + '/' + (element.getAttribute('data-shape-id') || '');
        cx = x = point.x;
        cy = y = point.y;
        reported.clear();
        stalled = stallDistance = 0;
        priorPressure = pressure();
        const bounds = canvas.getBoundingClientRect();
        const angle = cycle * 2.39996 + 0.7;
        const range = joint.startsWith('finger') ? bounds.width * 0.42 : 85;
        dx = Math.max(bounds.left + 4, Math.min(bounds.right - 4, x + Math.cos(angle) * range)) - x;
        dy = Math.max(bounds.top + 4, Math.min(bounds.bottom - 4, y + Math.sin(angle) * range)) - y;
        // Lift feet, flex the trunk, and extend the pointing hand toward a sight line.
        if (/^(foot|toe|shin|femur)/.test(joint)) {
          dx = Math.sign(bounds.x + bounds.width / 2 - x) * range * 0.25;
          dy = -range * 0.65;
        } else if (/fingerTip/.test(joint)) {
          dx = (x < bounds.x + bounds.width / 2 ? -1 : 1) * range;
          dy = -range * (0.25 + 0.15 * Math.sin(angle));
        } else if (kind === 'data-pressure-plate' || kind.includes('magnet')) {
          dx = 0;
        }
        dx = Math.max(bounds.left + 4 - x, Math.min(bounds.right - 4 - x, dx));
        dy = Math.max(bounds.top + 4 - y, Math.min(bounds.bottom - 4 - y, dy));
        start = structuredClone(readPose());
        previous = start;
        moved = false;
        send('pointerdown', point.hit);
        held = true;
        setStatus(id);
      } else if (frame <= 30) {
        const progress = Math.min(1, frame / 26);
        const t = progress ** 3 * (10 - 15 * progress + 6 * progress ** 2);
        const lastX = cx, lastY = cy;
        cx = x + dx * t;
        cy = y + dy * t;
        send('pointermove', canvas);
        const pose = readPose();
        if (Object.values(pose.joints).some(j => !Number.isFinite(j.localAngle)) || !Number.isFinite(pose.rootX + pose.rootY)) issue('Non-finite pose');
        moved ||= JSON.stringify(pose) !== JSON.stringify(start);
        const poseGesture = !['data-world-canvas', 'data-pressure-plate'].includes(kind);
        if (poseGesture && frame > 4) {
          const cursorStep = Math.hypot(cx - lastX, cy - lastY);
          const angleStep = Math.max(...Object.entries(pose.joints).map(([name, state]) =>
            Math.abs(((state.localAngle - previous.joints[name as keyof typeof pose.joints].localAngle + 540) % 360) - 180)));
          if (cursorStep > 0.5 && JSON.stringify(previous) === JSON.stringify(pose)) {
            stalled++;
            stallDistance += cursorStep;
            if (stalled >= 5 && stallDistance >= 12) issue('Friction: stalled response', { stalledFrames: stalled, cursorPixels: stallDistance });
          } else { stalled = stallDistance = 0; }
          if (angleStep > 45 && cursorStep < 12) issue('Tension: abrupt joint response', { angleDegrees: angleStep, cursorPixels: cursorStep });
          const currentPressure = pressure();
          if (currentPressure >= 0.75 && currentPressure - priorPressure > 0.15) issue('Tension: elevated solver pressure', { currentPressure, initialPressure: priorPressure });
        }
        previous = pose;
        if (poseGesture && frame >= 4 && !document.querySelector('[data-is-posing="true"]')) issue('Drag lost before release');
        const targetThumb = joint.replace('Tip', '');
        if (kind === 'data-joint-dot' && joint.startsWith('thumb') && Object.entries(pose.joints).some(([joint, state]) => joint !== targetThumb && state.localAngle !== start.joints[joint as keyof typeof start.joints].localAngle)) issue('Thumb rotated another joint');
      } else if (frame === 31) {
        if (!moved && kind !== 'data-world-canvas' && kind !== 'data-pressure-plate') issue('Drag produced no pose change');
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
    document.addEventListener('pointermove', yieldCanvas, true);
    document.addEventListener('pointerdown', yieldCanvas, true);
    window.addEventListener('pointerup', releaseUser, true);
    window.addEventListener('pointercancel', releaseUser, true);
    window.addEventListener('blur', blur);
    timer = window.setTimeout(tick, 600);
    return () => {
      document.removeEventListener('pointermove', yieldCanvas, true);
      document.removeEventListener('pointerdown', yieldCanvas, true);
      window.removeEventListener('pointerup', releaseUser, true);
      window.removeEventListener('pointercancel', releaseUser, true);
      window.removeEventListener('blur', blur);
      clearTimeout(timer);
      if (held) send('pointercancel', canvas);
    };
  }, [running, readPose]);
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(bugs, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'taffy-bugs.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }
  function selectMode(active: boolean) {
    try {
      const url = new URL(location.href);
      if (active) url.searchParams.set('taffy', '1');
      else url.searchParams.delete('taffy');
      history.replaceState(null, '', url);
    } catch {
      // Ignore history restrictions on file:// or sandboxed origins
    }
    setRunning(active);
  }
  return (
    <>
      <button
        type="button"
        aria-pressed={running}
        data-testid="button-toggle-taffy"
        className={`studio-control px-2 py-1 font-vera text-[10px] font-bold rounded-[2px] border shrink-0 cursor-pointer ${
          running
            ? 'bg-[#2C143B] border-[#6EE7B7] text-[#6EE7B7]'
            : 'bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white hover:bg-[#2C143B]'
        }`}
        title={running ? status || 'Stop automated pose checks' : 'Run automated pose checks locally'}
        onClick={() => selectMode(!running)}
      >
        TAFFY
      </button>
      {running && (
        <nav
          aria-label="Studio mode"
          data-testid="taffy-active-row"
          className="basis-full flex items-center justify-between gap-2 border-t border-[#EBE0F5]/14 pt-1 mt-0.5 text-[11px]"
        >
          <span className="font-vera text-[10px] text-[#6EE7B7] truncate min-w-0">
            TAFFY ACTIVE{status ? ` · ${status}` : ''}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {bugs.length > 0 && (
              <button
                type="button"
                onClick={download}
                title="Download recent findings"
                className="studio-control px-2 py-0.5 text-[10px] rounded-[2px] border bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white cursor-pointer"
              >
                {bugs.length} findings ↓
              </button>
            )}
            {archiveError && <span role="alert">File write failed · download findings</span>}
            <button
              type="button"
              aria-pressed={!running}
              className="studio-control px-2 py-0.5 text-[10px] rounded-[2px] border bg-[#1D1026] border-[#EBE0F5]/20 text-[#EFEAF4] hover:text-white cursor-pointer"
              onClick={() => selectMode(false)}
            >
              Pose
            </button>
          </div>
        </nav>
      )}
    </>
  );
}
