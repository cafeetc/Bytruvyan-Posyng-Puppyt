import { TracedJointEffect } from './TracedJointEffect';
import type { PuppetSession } from '../interaction/PuppetSession';
import { OK_INSTRUCTION, STAGE_TEXT } from '../interaction/PuppetSession';
import { computeArmature, createPosePreset } from '../utils/kinematics';

/** Scene presentation only. All contacts, targeting, drawing, props and progression use the shared session. */
export function JourneyOverlay({ session, legacyModel=false, darkMode=false, greyscaleMode=false }: { session: PuppetSession; legacyModel?: boolean; darkMode?: boolean; greyscaleMode?: boolean }) {
  const j = session.joints, origin = session.engine.getCanvasOrigin();
  const rest = computeArmature(createPosePreset('tpose', { ...session.engine.getArmature(), rootX: origin.x, rootY: origin.y }), origin);
  const greetingY = session.groundY - (session.groundY - rest.head.y) - Math.hypot(rest.handR.x - rest.humerusR.x, rest.handR.y - rest.humerusR.y) - 65;
  const titleY = session.stage === 'name' ? j.lip.y - 225 : rest.head.y - 95;
  const message = STAGE_TEXT[session.stage];
  return <g data-journey-stage={session.stage} fontFamily="UMTypewriter, monospace" pointerEvents="none">
    {session.jumpState.phase === 'armed' && <text x={j.pelvis.x} y={j.pelvis.y - 20} textAnchor="middle" fontSize="12" fill="#467C59">RELEASE TO JUMP</text>}
    {session.strokes.map(stroke => <polyline key={stroke.id} data-ink-stroke={stroke.id} points={stroke.points.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
    {Object.values(session.anchors).map(anchor => legacyModel && anchor && <g key={anchor.jointId} data-magnetic-anchor={anchor.jointId}>
      <circle cx={anchor.target.x} cy={anchor.target.y} r={anchor.owner === 'gum' ? 3 : 5} fill={anchor.active ? '#467C59' : 'none'} stroke="#467C59" />
      {!anchor.active && Math.hypot(j[anchor.jointId].x - anchor.target.x, j[anchor.jointId].y - anchor.target.y) < 100 && <line x1={anchor.target.x} y1={anchor.target.y} x2={j[anchor.jointId].x} y2={j[anchor.jointId].y} stroke="#467C59" strokeWidth="1" strokeDasharray={anchor.owner === 'gum' ? undefined : '3 3'} opacity=".65" />}
    </g>)}
    {(['R', 'L'] as const).map(side => { const tape = session.tapes[side], tip = j[side === 'R' ? 'fingerTipR' : 'fingerTipL']; return tape && <g key={side} data-persistent-tape={side}>
      <line x1={tip.x} y1={tip.y} x2={tape.endpoint.x} y2={tape.endpoint.y} stroke="#467C59" strokeWidth="1.5" />
      {legacyModel ? <circle cx={tape.endpoint.x} cy={tape.endpoint.y} r="4" fill="#467C59" />
        : <TracedJointEffect source="5" x={tape.endpoint.x} y={tape.endpoint.y} radius={4} darkMode={darkMode} greyscaleMode={greyscaleMode} />}
    </g>; })}
    {session.measurement !== null && <g data-measurement={session.measurement}>
      <line x1={session.tapes.R!.endpoint.x} y1={session.tapes.R!.endpoint.y} x2={session.tapes.L!.endpoint.x} y2={session.tapes.L!.endpoint.y} stroke="#467C59" strokeDasharray="3 3" />
      <text x={(session.tapes.R!.endpoint.x + session.tapes.L!.endpoint.x) / 2} y={(session.tapes.R!.endpoint.y + session.tapes.L!.endpoint.y) / 2 - 10} textAnchor="middle" fontSize="12" fill="#2B6042">{session.measurement.toFixed(2)} world px</text>
    </g>}
    {session.props.map(prop => <g key={prop.id} data-scene-prop={prop.kind} transform={`translate(${prop.center.x} ${prop.center.y}) rotate(${prop.angle * 180 / Math.PI})`}>
      {prop.kind === 'artifact' ? <><path d={`M ${Array.from({ length: 8 }, (_, i) => { const a = (i + .5) * Math.PI / 4; return `${Math.cos(a) * prop.radius},${Math.sin(a) * prop.radius}`; }).join(' L ')} Z`} fill="#762E46" stroke="#241422" strokeWidth="2" /><path d="M-9-5H4V3H10M-4 8V-9" stroke="#DBACC2" fill="none" strokeWidth="3" /></> : <><path d="M-5 28L-5-23L0-34L5-23V28Z" fill="#CEAA67" stroke="#302238" strokeWidth="1.5" /><path d="M-3-27L0-34L3-27Z" fill="#302238" /><text x="0" y="45" fontSize="9" textAnchor="middle">PENCYL</text></>}
    </g>)}
    {session.greeting && session.stage === 'off' && <text x={origin.x} y={greetingY} fontSize="24" textAnchor="middle">WELCOME BYTRUVYUS</text>}
    {session.stage !== 'off' && <>
      {session.stage === 'choice' ? <>
        <text x={j.lip.x} y={j.lip.y - 24} fontSize="12" textAnchor="middle">{['HAVE', 'YOU', 'NO', 'NAME?'].map((word, i) => <tspan x={j.lip.x} dy={i ? 14 : 0} key={word}>{word}</tspan>)}</text>
        {session.choiceRects().map((rect, index) => <g key={index}><text x={rect.x + 30} y={rect.y + 48} textAnchor="middle" fontSize="62">{index ? 'N' : 'Y'}</text><text x={rect.x + 30} y={rect.y + 80} fontSize="9" textAnchor="middle">{index ? 'I HAVE A NAME.' : 'I HAVE NO NAME.'}</text></g>)}
      </> : <text x={origin.x} y={titleY} textAnchor="middle" fontSize={session.stage === 'loading' ? 13 : 19}>{message.split('\n').map((line, i) => <tspan key={i} x={origin.x} dy={i ? 27 : 0}>{line}</tspan>)}</text>}
      {session.stage === 'name' && <>
        {session.letters().map(letter => <g key={letter.char} data-bytruvyja-tile={letter.char}><circle cx={letter.x} cy={letter.y} r={letter.radius} fill="transparent" /><text data-name-letter={letter.char} x={letter.x} y={letter.y + 5} fontSize="17" textAnchor="middle">{letter.char}</text></g>)}
        <text x={origin.x} y={j.lip.y - 160} fontSize="24" textAnchor="middle">{session.displayName || '·'}</text>
      </>}
      {session.stage === 'artifact' && <text x={origin.x} y={titleY + 70} textAnchor="middle" fontSize="24">{session.optimizedName}</text>}
      {session.stage === 'artifact' && session.props.some(p => p.kind === 'artifact') && <text x={origin.x + 300} y={j.lip.y + 5} textAnchor="middle" fontSize="11"><tspan x={origin.x + 300}>OH NO! AN ARTIFACT APPEARED.</tspan><tspan x={origin.x + 300} dy="16">FIRE YOUR FACE CANNON.</tspan></text>}
      {session.stage === 'gum' && <g opacity=".3" stroke="#467C59" strokeWidth="3" fill="none"><path d={`M${j.pelvis.x} ${j.pelvis.y}l-45-10m0 0l10-7m-10 7l7 12`} /><path d={`M${j.femurR.x} ${j.femurR.y}q-50 70-80 30t-10 70`} /></g>}
      {session.confirming && <g data-ok-armed={session.faceHovered}>
        {legacyModel && <circle cx={j.lip.x} cy={j.lip.y} r={session.faceRadius + 5} fill="none" stroke="#467C59" strokeWidth={session.faceHovered ? 2 : 1} strokeDasharray="3 3" />}
        <text x={origin.x} y={session.groundY + 45} fontSize="12" textAnchor="middle">{OK_INSTRUCTION}</text>
      </g>}
      {session.stage === 'hazard' && <g fill="#762E46" opacity=".7">{Array.from({ length: 12 }, (_, i) => <rect key={i} x={j.pelvis.x - 60 + (i % 4) * 32} y={j.pelvis.y + Math.floor(i / 4) * 35} width="12" height="12" />)}</g>}
    </>}
  </g>;
}

export function PuppetControls({ session, onStart, onExit, onReset }: { session: PuppetSession; onStart: () => void; onExit: () => void; onReset: () => void }) {
  return <div className="w-full border-t border-white/10 pt-1 text-[#FAF6FF] font-vera text-[11px]" data-puppet-controls>
    <div className="flex flex-wrap gap-x-3 gap-y-2 items-center">
      {session.stage === 'off' ? <button data-testid="button-tutorial" onClick={onStart}>Tutorial</button> : <button data-testid="button-exit-tutorial" onClick={onExit}>Exit tutorial</button>}
      <button data-testid="button-undo" onClick={() => session.undoPose()}>Undo</button>
      <button onClick={() => session.redoPose()}>Redo</button>
      <button data-testid="button-pin" onClick={() => session.togglePin()} title="DOUBLE-CLICK ANY JOINT TO PIN IT. DOUBLE-CLICK AGAIN TO RELEASE.">Pin · {session.selected}</button>
      <button data-testid="button-return" aria-pressed={session.spaceAction === 'return'} onClick={() => { session.arm('return'); session.returnToAnchor(session.selected); }}>Return</button>
      {session.hasPencyl && <button data-testid="button-draw" aria-pressed={session.spaceAction === 'draw'} onClick={() => session.arm('draw')}>Draw · {session.drawing ? 'ON' : 'SPACE'}</button>}
      {(['R', 'L'] as const).map(side => session.tapes[side] && <button key={side} onClick={() => session.removeTape(side)}>Release tape {side}</button>)}
      {session.gaze && <button onClick={() => session.clearGaze()}>Release gaze</button>}
      <button data-testid="button-full-reset" onClick={onReset}>Reset</button>
      {session.stage === 'off' && <details><summary>Objects</summary><div className="flex gap-3 py-2"><button onClick={() => session.spawnPencyl()}>Pencyl</button><button onClick={() => session.spawnArtifact()}>Artifact</button></div></details>}
    </div>
    <div className="mt-1 text-[#B7A7C2]">{session.confirming ? (session.faceHovered ? 'Click faceplate or press Space to confirm' : 'Hover faceplate to arm OK') : session.spaceAction ? `SPACE · ${session.spaceAction.toUpperCase()}` : 'Shift · FK   Command · retain   Option · attach / gaze'} · Double-click a joint to pin / release.</div>
    {session.notice && <div role="status" className="mt-1 text-[#F4C98C]">{session.notice}</div>}
  </div>;
}
