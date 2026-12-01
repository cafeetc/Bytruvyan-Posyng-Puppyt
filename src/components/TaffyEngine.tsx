import { auditJointAttachments } from '../utils/attachmentAudit';
import { captureLimbBends, computeArmature, GROUND_CONTACT_TOLERANCE_PX } from '../utils/kinematics';
import { useEffect, useState } from 'react';
import { chooseTaffyPath, initialTaffyExperience, learnTaffyGesture, sampleTaffyPath } from '../utils/taffyLearning';
import type { TaffyExperience, TaffyPath } from '../utils/taffyLearning';
import issues from '../data/taffyIssues.json';
import { captureTaffyStage } from '../utils/taffyScreenshot';
import type { ArmatureState } from '../types/rig';

const attributes = ['data-asset-joint-owner', 'data-joint-dot', 'data-joint-id', 'data-arm-swivel-dot', 'data-hip-toggle-dot',
  'data-torso-ik-handle',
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
const guidedTargets = ['neck', 'head', 'thorax', 'lumbar', 'swivelR', 'swivelL', 'footR', 'footL', 'handR', 'handL', 'fingerTipR', 'fingerTipL'] as const;
type Result = { name: string; outcome: string; toeDrift: number | null; angleStep: number; samples: number; groundTravel: number | null };
const key = 'taffy-bugs-v1';
const experienceKey = 'bitruvius.taffy.experience.v1';
const replayKey = 'bitruvius.taffy.replays.v1';
type Replay = {
  key: string; kind: string; joint: string; shape: string; shift: boolean;
  dx: number; dy: number; path?: TaffyPath; arcScale?: number; code: string; failures: number; cleanRuns: number; cleanStreak: number;
};
function readReplays(): Replay[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(replayKey) || '[]');
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row && attributes.includes(row.kind) && typeof row.joint === 'string' &&
      typeof row.key === 'string' && Number.isFinite(row.dx) && Number.isFinite(row.dy)).slice(-40);
  } catch { return []; }
}
type Finding = { target: string; reason: string; cycle: number; frame: number; cursor: number[]; start: ArmatureState; actual: ArmatureState };

export function TaffyEngine({ readPose, onStart }: { readPose: () => ArmatureState; onStart?: () => void }) {
  const [running, setRunning] = useState(false);
  const [archiveError, setArchiveError] = useState(false);
  const [status, setStatus] = useState('');
  const [replayCount, setReplayCount] = useState(() => readReplays().length);
  const [results, setResults] = useState<Result[]>([]);
  const [bugs, setBugs] = useState<Finding[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(saved) ? saved.slice(-48) : []; }
    catch { return []; }
  });
  useEffect(() => {
    if (!running) return;
    const runId = crypto.randomUUID();
    let sweep = 0, replayIndex = 0, cycle = 0, frame = 0, timer = 0, held = false, moved = false;
    let x = 0, y = 0, dx = 0, dy = 0, cx = 0, cy = 0;
    let id = '', joint = '', kind = '', stalled = 0, stallDistance = 0;
    let replay: Replay | undefined;
    let shape = '';
    let path: TaffyPath = 'direct';
    let arcScale = 1;
    let measuredCursorStep = 0;
    let experienceId = '';
    let observedDrag = '';
    const respondingJoints = new Set<string>();
    const experience = new Map<string, TaffyExperience>();
    try {
      for (const [id, row] of Object.entries(JSON.parse(localStorage.getItem(experienceKey) || '{}'))) {
        const sample = row as TaffyExperience;
        if (sample && Number.isFinite(sample.scale) && sample.scale >= 0.35 && sample.scale <= 1.2 &&
            Number.isInteger(sample.attempts) && Number.isInteger(sample.clean)) experience.set(id, sample);
      }
    } catch { /* Start with an empty record if storage is unavailable. */ }
    let pivot: { x: number; y: number } | null = null;
    let retries = 0, failedAt: number | null = null;
    let shift = false, peakAngle = 0, committedSamples = 0, peakToeDrift = 0;
    let pickupToe: { x: number; y: number } | null = null;
    let previous: ArmatureState, start: ArmatureState;
    const reported = new Set<string>();
    let priorPressure = 0;
    let startGround = 0, peakGroundTravel = 0;
    let startPenetration = 0, penetratingFrames = 0;
    const penetration = () => Number(canvas.querySelector('[data-ground-y]')?.getAttribute('data-foot-penetration') ?? 0);
    const ground = () => Number(canvas.querySelector('[data-ground-y]')?.getAttribute('data-ground-y') ?? NaN);
    const checkGround = () => {
      const currentGround = ground();
      const travel = Math.abs(currentGround - startGround);
      peakGroundTravel = Math.max(peakGroundTravel, travel);
      if (kind !== 'data-pressure-plate' && travel > 0.01) {
        void issue('Ground moved during ordinary drag', { startGround, currentGround });
      }
    };
    let userPointer: number | null = null;
    let resumeAfter = 0;
    const yieldCanvas = (event: PointerEvent) => {
      if (!event.isTrusted || !(event.target instanceof Element) ||
          !event.target.closest('[data-world-canvas]')) return;
      if (event.type === 'pointerdown') userPointer = event.pointerId;
      resumeAfter = performance.now() + 1800;
      if (held) send('pointercancel', canvas);
      held = false;
      if (frame !== 0) recordResult('Interrupted by user');
      retries = 0;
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
      clientX: cx, clientY: cy, shiftKey: shift, button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    }));
    function saveReplays(rows: Replay[]) {
      const bounded = rows.slice(-40);
      try { localStorage.setItem(replayKey, JSON.stringify(bounded)); } catch { setArchiveError(true); }
      setReplayCount(bounded.filter(row => row.cleanStreak < 3).length);
    }
    const issue = async (reason: keyof typeof issues, measurements?: Record<string, unknown>) => {
      if (reported.has(reason)) return;
      reported.add(reason);
      failedAt ??= frame;
      const [code, inspect, guidance] = issues[reason];
      const replayId = JSON.stringify([kind, joint, shape, shift, path, code]);
      if (kind && joint) {
        const rows = readReplays();
        const prior = rows.find(row => row.key === replayId);
        saveReplays([...rows.filter(row => row.key !== replayId), {
          key: replayId, kind, joint, shape, shift, dx, dy, path, arcScale, code,
          failures: (prior?.failures ?? 0) + 1, cleanRuns: prior?.cleanRuns ?? 0, cleanStreak: 0,
        }]);
      }
      const actual = structuredClone(readPose());
      const before = computeArmature(start), after = computeArmature(actual);
      const toeDrift = (side: 'L' | 'R') => {
        const key = `toe${side}` as const;
        return Math.hypot(after[key].x - before[key].x, after[key].y - before[key].y);
      };
      const entry = { version: 5, path, arcScale, replayId, replayedFrom: replay?.key, shift, toeDriftWorldPx: { L: toeDrift('L'), R: toeDrift('R') }, pickupBends: captureLimbBends(before), currentBends: captureLimbBends(after), dragType: canvas.dataset.dragType, dragTarget: canvas.dataset.dragTarget, pointerId: canvas.dataset.dragPointer, code, inspect, guidance, screenshot: null as string | null, time: new Date().toISOString(), runId, startCursor: [x, y], targetCursor: [x + dx, y + dy], previous, target: id, measurements, reason, cycle, frame, cursor: [cx, cy], start, actual };
      // Publish the exact failing pose before cancellation or screenshot work can replace it.
      window.dispatchEvent(new CustomEvent('taffy:finding', { detail: entry }));
      if (import.meta.env.DEV) {
        void fetch('/api/taffy/findings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry) }).then(response => {
          if (!response.ok) setArchiveError(true);
        }).catch(() => setArchiveError(true));
      }
      try { entry.screenshot = await captureTaffyStage(canvas); } catch { /* JSON was already published. */ }
      setBugs(old => {
        const next = [...old.slice(-47), entry];
        try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* available for download in memory */ }
        return next;
      });
    };
    function recordResult(outcome: string) {
      const row = { name: id, outcome, toeDrift: pickupToe ? peakToeDrift : null,
        angleStep: peakAngle, samples: committedSamples,
        groundTravel: outcome === 'Target unavailable' ? null : peakGroundTravel };
      setResults(rows => [...rows.slice(-11), row]);
      if (replay && outcome === 'No flags') {
        saveReplays(readReplays().map(item => item.key === replay?.key
          ? { ...item, cleanRuns: item.cleanRuns + 1, cleanStreak: item.cleanStreak + 1 } : item));
      }
      if (!replay && !['Target unavailable', 'Interrupted by user'].includes(outcome)) {
        const prior = experience.get(experienceId) ?? initialTaffyExperience;
        const clean = outcome === 'No flags';
        const next = {
          ...learnTaffyGesture(prior, clean),
          observations: clean ? { ...prior.observations, [path]: {
            drag: observedDrag, joints: [...respondingJoints], groundTravel: peakGroundTravel,
          } } : prior.observations,
        };
        experience.delete(experienceId);
        experience.set(experienceId, next);
        if (experience.size > 180) experience.delete(experience.keys().next().value!);
        try { localStorage.setItem(experienceKey, JSON.stringify(Object.fromEntries(experience))); } catch { /* In-memory learning remains available. */ }
      }
      if (!replay) sweep++;
      else replayIndex++;
      cycle++;
    }
    function tick() {
      if (document.hidden || canvas?.closest('[data-pencil-mode="true"]') || userPointer !== null || performance.now() < resumeAfter) { timer = window.setTimeout(tick, 100); return; }
      let delay = 1000 / 24;
      if (frame === 0) {
        canvas = document.querySelector('[data-world-canvas]')!;
        if (!canvas) { timer = window.setTimeout(tick, 250); return; }
        const controls = [...canvas.querySelectorAll(selector), canvas];
        const candidates = cycle % 4 === 3 ? readReplays().filter(row => row.cleanStreak < 3) : [];
        replay = candidates[replayIndex % candidates.length];
        const probe = sweep % (guidedTargets.length * 2 + controls.length);
        const guided = probe < guidedTargets.length * 2;
        const target = !replay && guided ? guidedTargets[Math.floor(probe / 2)] : undefined;
        shift = replay?.shift ?? (guided ? probe % 2 === 1 : Math.floor(sweep / (guidedTargets.length * 2 + controls.length)) % 2 === 1);
        let element = replay
          ? controls.find(control => control.getAttribute(replay!.kind) === replay!.joint &&
              (control.getAttribute('data-shape-id') || '') === replay!.shape)
          : target ? canvas.querySelector(`[data-joint-dot="${target}"]`) : controls[probe - guidedTargets.length * 2];
        let point = element && hitPoint(element, canvas);
        if (!point && target) {
          // Shared pivots can cover an invisible hit area; exercise the authored
          // marker or bone instead of declaring the neck/thorax unavailable.
          for (const candidate of canvas.querySelectorAll(`[data-asset-joint-owner="${target}"], [data-joint-id="${target}"]`)) {
            const visible = hitPoint(candidate, canvas);
            if (visible) { element=candidate; point=visible; break; }
          }
        }
        kind = replay?.kind ?? (element ? attributes.find(attr => element.hasAttribute(attr))! : '');
        joint = replay?.joint ?? (element?.getAttribute(kind) || target || '');
        shape = replay?.shape ?? element?.getAttribute('data-shape-id') ?? '';
        id = replay ? `Replay ${replay.code} · ${joint}` : guided ? `${shift ? 'Shift' : 'Default'} · ${joint}`
          : `${kind.slice(5)}/${joint}/${shape}`;
        if (!point) {
          if (++retries < 3) { timer = window.setTimeout(tick, 120); return; }
          retries = 0;
          pickupToe = null;
          peakAngle = committedSamples = 0;
          recordResult('Target unavailable');
          timer = window.setTimeout(tick, 100);
          return;
        }
        retries = 0;
        failedAt = null;
        pivot = null;
        cx = x = point.x;
        cy = y = point.y;
        reported.clear();
        stalled = stallDistance = 0;
        priorPressure = pressure();
        startGround = ground();
        peakGroundTravel = 0;
        startPenetration = penetration();
        penetratingFrames = 0;
        const bounds = canvas.getBoundingClientRect();
        const angle = cycle * 2.39996 + 0.7;
        experienceId = JSON.stringify([kind, joint, shape, shift]);
        const learned = experience.get(experienceId) ?? initialTaffyExperience;
        const fixedPath = kind === 'data-pressure-plate' || kind === 'data-world-canvas' || kind.includes('magnet');
        path = kind === 'data-pressure-plate' ? 'return' : fixedPath ? 'direct' : replay ? replay.path ?? 'direct' : chooseTaffyPath(learned);
        arcScale = replay?.arcScale ?? (fixedPath ? 1 : learned.scale);
        const range = (joint.startsWith('finger') ? bounds.width * 0.42 : 85) * arcScale;
        dx = Math.max(bounds.left + 4, Math.min(bounds.right - 4, x + Math.cos(angle) * range)) - x;
        dy = Math.max(bounds.top + 4, Math.min(bounds.bottom - 4, y + Math.sin(angle) * range)) - y;
        // Lift feet, flex the trunk, and extend the pointing hand toward a sight line.
        if (/^(foot|toe|shin|femur)/.test(joint)) {
          dx = Math.sign(bounds.x + bounds.width / 2 - x) * range * 0.25;
          dy = -range * 0.65;
        } else if (/fingerTip/.test(joint)) {
          dx = (x < bounds.x + bounds.width / 2 ? -1 : 1) * range;
          dy = -range * (0.25 + 0.15 * Math.sin(angle));
        } else if (kind === 'data-pressure-plate') {
          dx = 0;
          dy = -8;
        } else if (kind.includes('magnet')) {
          dx = 0;
        }
        dx = Math.max(bounds.left + 4 - x, Math.min(bounds.right - 4 - x, dx));
        dy = Math.max(bounds.top + 4 - y, Math.min(bounds.bottom - 4 - y, dy));
        if (replay && kind !== 'data-pressure-plate') {
          dx = Math.max(bounds.left + 4 - x, Math.min(bounds.right - 4 - x, replay.dx));
          dy = Math.max(bounds.top + 4 - y, Math.min(bounds.bottom - 4 - y, replay.dy));
        }
        if (shift && joint) {
          const pivotId = joint.replace('Tip', '');
          const rect = canvas.querySelector(`[data-joint-dot="${pivotId}"]`)?.getBoundingClientRect();
          if (rect) pivot = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }
        start = structuredClone(readPose());
        previous = readPose();
        measuredCursorStep = 0;
        peakAngle = committedSamples = peakToeDrift = 0;
        const support = joint.startsWith('foot') ? (joint.endsWith('R') ? 'toeL' : 'toeR') : undefined;
        pickupToe = support ? computeArmature(start)[support] : null;
        moved = false;
        observedDrag = '';
        respondingJoints.clear();
        send('pointerdown', point.hit);
        held = true;
        setStatus(`${id} · ${path}`);
      } else if (frame <= 30) {
        checkGround();
        const depth = penetration();
        penetratingFrames = depth > Math.max(GROUND_CONTACT_TOLERANCE_PX, startPenetration + 2) ? penetratingFrames + 1 : 0;
        if (penetratingFrames === 3) void issue('Foot passed below the ground', { depth, startPenetration });
        const pose = readPose();
        const separations = auditJointAttachments(computeArmature(pose));
        if (separations.length) void issue('Joint separated from parent', { separations });
        if (Object.values(pose.joints).some(j => !Number.isFinite(j.localAngle)) || !Number.isFinite(pose.rootX + pose.rootY)) issue('Non-finite pose');
        if (pose !== previous) {
          committedSamples++;
          if (pickupToe) {
            const toe = computeArmature(pose)[joint.endsWith('R') ? 'toeL' : 'toeR'];
            peakToeDrift = Math.max(peakToeDrift, Math.hypot(toe.x - pickupToe.x, toe.y - pickupToe.y));
          }
        }
        moved ||= JSON.stringify(pose) !== JSON.stringify(start);
        observedDrag = canvas.dataset.dragType || observedDrag;
        const poseGesture = !['data-world-canvas', 'data-pressure-plate'].includes(kind);
        if (poseGesture && frame > 1) {
          const cursorStep = measuredCursorStep;
          let angleStep = 0, largestJoint = '';
          for (const [name, state] of Object.entries(pose.joints)) {
            const delta = Math.abs(((state.localAngle - previous.joints[name as keyof typeof pose.joints].localAngle + 540) % 360) - 180);
            if (delta > 0.2) respondingJoints.add(name);
            if (delta > angleStep) { angleStep = delta; largestJoint = name; }
          }
          peakAngle = Math.max(peakAngle, angleStep);
          const rootStep = Math.hypot(pose.rootX - previous.rootX, pose.rootY - previous.rootY);
          if (frame > 3 && cursorStep < 0.3 && rootStep > 18) {
            void issue('Root jumped under a stationary cursor', { rootWorldPx: rootStep, cursorPixels: cursorStep });
          }
          if (cursorStep > 0.5 && JSON.stringify(previous) === JSON.stringify(pose)) {
            stalled++;
            stallDistance += cursorStep;
            if (stalled >= 5 && stallDistance >= 12) issue('Friction: stalled response', { stalledFrames: stalled, cursorPixels: stallDistance });
          } else { stalled = stallDistance = 0; }
          if (angleStep > 45 && cursorStep < 12) issue('Tension: abrupt joint response', { largestJoint, angleDegrees: angleStep, cursorPixels: cursorStep });
          const currentPressure = pressure();
          if (currentPressure >= 0.75 && currentPressure - priorPressure > 0.15) issue('Tension: elevated solver pressure', { currentPressure, initialPressure: priorPressure });
        }
        if (poseGesture && frame >= 4 && canvas.dataset.dragPointer !== '12345') issue('Drag lost before release');
        const targetThumb = canvas.dataset.dragTarget ?? '';
        if (observedDrag === 'fk_rotate' && /^thumb[RL]$/.test(targetThumb) && Object.entries(pose.joints).some(([joint, state]) => joint !== targetThumb && joint !== (targetThumb.endsWith('R') ? 'fingerR' : 'fingerL') && state.localAngle !== start.joints[joint as keyof typeof start.joints].localAngle)) issue('Thumb rotated another joint');
        previous = pose;
        if (failedAt !== null) {
          send('pointercancel', canvas);
          held = false;
          recordResult(`Flagged at frame ${failedAt}`);
          frame = -1;
          delay = 700;
        } else {
          const sample = sampleTaffyPath(path, frame / 26, dx, dy);
          const bounds = canvas.getBoundingClientRect();
          let nextX = x + sample.x, nextY = y + sample.y;
          if (pivot) {
            const pickupX = x - pivot.x, pickupY = y - pivot.y;
            const pickupRadius = Math.hypot(pickupX, pickupY);
            const bearing = pickupRadius > 0.01 ? Math.atan2(pickupY, pickupX) : -Math.PI / 2;
            const radius = pickupRadius + Math.max(0, 14 - pickupRadius) * Math.min(1, sample.reach * 3);
            const turn = sample.reach * arcScale * (joint.endsWith('R') ? -1 : 1) * Math.PI / 3;
            nextX = pivot.x + radius * Math.cos(bearing + turn);
            nextY = pivot.y + radius * Math.sin(bearing + turn);
          }
          nextX = Math.max(bounds.left + 4, Math.min(bounds.right - 4, nextX));
          nextY = Math.max(bounds.top + 4, Math.min(bounds.bottom - 4, nextY));
          measuredCursorStep = Math.hypot(nextX - cx, nextY - cy);
          cx = nextX;
          cy = nextY;
          send('pointermove', canvas);
        }
      } else if (frame === 31) {
        if (!moved && kind !== 'data-world-canvas' && kind !== 'data-pressure-plate') issue('Drag produced no pose change');
        if (kind === 'data-pressure-plate' && peakGroundTravel < 0.05) {
          void issue('Ground drag produced no live movement', { startGround, peakGroundTravel });
        }
        send(failedAt === null ? 'pointerup' : 'pointercancel', canvas);
        held = false;
          delay = 1500;
      } else {
        if (canvas.dataset.dragPointer === '12345') issue('Drag remained active after release');
        checkGround();
        if (kind === 'data-pressure-plate' && Math.abs(ground() - startGround) > 0.01) {
          void issue('Ground drag failed to restore height', { startGround, currentGround: ground() });
        }
        recordResult(failedAt === null ? 'No flags' : `Flagged at frame ${failedAt}`);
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
    let experience = {};
    try { experience = JSON.parse(localStorage.getItem(experienceKey) || '{}'); } catch { /* Findings are still exportable. */ }
    const output = { version: 5, findings: bugs, replays: readReplays(), experience };
    const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'taffy-bugs.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }
  return <>
  <button type="button" aria-pressed={running} className="studio-control shrink-0 px-2 py-1 aria-pressed:text-[#6EE7B7]"
    title={`${running ? status : 'Start automated checks'} · ${bugs.length} recent findings · Shift-click to download${archiveError ? ' · Local file write failed' : ''}`}
    onClick={event => { if (event.shiftKey) download(); else { if (!running) onStart?.(); setRunning(!running); } }}>TAFFY</button>
  <details className="shrink-0 text-[10px]">
    <summary className="cursor-pointer">TAFFY results</summary>
    <aside aria-label="TAFFY live results" className="max-h-36 overflow-auto font-mono text-[10px]">
      <div data-taffy-status>{status || 'Waiting for canvas'} · {bugs.length} recent findings · {replayCount} replay cases</div>
      <table className="mt-1 [&_td]:pr-2 [&_th]:pr-2">
        <thead><tr><th>Gesture</th><th>Outcome</th><th>Toe drift (world px)</th><th>Peak step</th><th>Samples</th><th>Ground travel (world px)</th></tr></thead>
        <tbody>{results.map((row, index) => <tr key={index} data-taffy-result>
          <td>{row.name}</td><td>{row.outcome}</td><td>{row.toeDrift === null ? '—' : row.toeDrift.toFixed(2)}</td>
          <td>{row.angleStep.toFixed(1)}°</td><td>{row.samples}</td><td>{row.groundTravel?.toFixed(2) ?? '—'}</td>
        </tr>)}</tbody>
      </table>
    </aside>
  </details>
  </>;
}
