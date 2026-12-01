import { useEffect, useRef, useState } from 'react';
import type { ArmatureState, Point2D } from '../types/rig';
import { awakening, elastisnap, newShot, parseFilm, type ChoicePart, type Film, type FilmCamera, type FilmMark, type Shot } from './project';
import { circleRectOverlap } from '../interaction/geometry';

type Options = {
  readPose: () => ArmatureState; writePose: (pose: ArmatureState) => void;
  resetPose: () => void; camera: FilmCamera; writeCamera: (camera: FilmCamera) => void;
  size: { width: number; height: number }; lip: Point2D; head: Point2D; 
  onOpeningChoice: () => void;
  choicePoints: { part: ChoicePart; point: Point2D; radius: number }[];
};

export function useAnimationTable(options: Options) {
  const live = useRef(options);
  live.current = options;
  const saved = useRef<{ pose: ArmatureState; camera: FilmCamera } | null>(null);
  const [mode, setMode] = useState<'off' | 'edit' | 'play'>('off');
  const [film, setFilm] = useState<Film>(() => structuredClone(awakening));
  const editorDraft = useRef<Film | null>(null);
  const [index, setIndex] = useState(0);
  const [frame, setFrame] = useState(0);
  const [finished, setFinished] = useState(false);
  const [status, setStatus] = useState('');
  const [selectedMark, setSelectedMark] = useState(0);
  const [editingText, setEditingText] = useState(false);
  const resizeShot = useRef<{ x: number; frames: number } | null>(null);
  const stripDrag = useRef<number | null>(null);
  const markDrag = useRef<{ index: number; x: number; y: number; mark: FilmMark } | null>(null);
  const baseLip = useRef(options.lip);
  const clockStart = useRef(0);
  const editPosition = useRef({ index: 0, frame: 0 });
  const transitionFrom = useRef(options.camera);
  const transitionTo = useRef(options.camera);
  const shot = film.shots[index] ?? film.shots[0];

  function compose(next: Shot) {
    const o = live.current;
    if (next.camera) return next.camera;
    if (next.framing === 'puppet') return saved.current?.camera ?? o.camera;
    const center = next.framing === 'lip' ? o.lip : o.head;
    const zoom = Math.min(o.size.width, o.size.height) / (next.framing === 'lip' ? 85 : 265);
    return { zoom, pan: { x: o.size.width / 2 - center.x * zoom, y: o.size.height / 2 - center.y * zoom } };
  }

  function select(nextFilm: Film, nextIndex: number, animate = false) {
    const o = live.current;
    const next = nextFilm.shots[nextIndex];
    transitionFrom.current = o.camera;
    if (next.pose) o.writePose(next.pose);
    else o.resetPose();
    setIndex(nextIndex);
    setSelectedMark(0);
    setEditingText(false);
    clockStart.current = performance.now();
    setFrame(0);
    setFinished(false);
    // The camera is composed after React has received the selected pose.
    pendingCamera.current = { shot: next, animate };
  }
  const pendingCamera = useRef<{ shot: Shot; animate: boolean } | null>(null);
  const [transition, setTransition] = useState(false);
  useEffect(() => {
    const pending = pendingCamera.current;
    if (!pending) return;
    pendingCamera.current = null;
    baseLip.current = live.current.lip;
    transitionTo.current = compose(pending.shot);
    setTransition(pending.animate && pending.shot.transition === 'elastisnap');
    live.current.writeCamera(pending.animate && pending.shot.transition === 'elastisnap'
      ? transitionFrom.current : transitionTo.current);
  });

  function open(play: boolean) {
    if (!saved.current) saved.current = { pose: structuredClone(live.current.readPose()), camera: live.current.camera };
    if (play) { editorDraft.current = film; editPosition.current = { index: 0, frame: 0 }; }
    const project = play ? structuredClone(awakening) : film;
    setFilm(project);
    setMode(play ? 'play' : 'edit');
    select(project, 0);
  }
  function close() {
    const previous = saved.current;
    saved.current = null;
    pendingCamera.current = null;
    setMode('off');
    if (editorDraft.current) { setFilm(editorDraft.current); editorDraft.current = null; }
    if (previous) {
      live.current.writePose(previous.pose);
      live.current.writeCamera(previous.camera);
    }
  }

  const transitionFrames = transition ? 6 : 0;
  const limit = shot.frames + transitionFrames;
  function advance(destination = shot.next) {
    const next = destination ? film.shots.findIndex(candidate => candidate.id === destination) : index + 1;
    if (next >= 0 && next < film.shots.length) select(film, next, true);
    else setFinished(true);
  }
  useEffect(() => {
    if (mode !== 'play' || finished || (shot.advance === 'choice' && frame >= limit)) return;
    const timer = window.setTimeout(() => {
      if (shot.advance === 'time' && frame + 1 >= limit) advance();
      else {
        if (transition && frame < 6) live.current.writeCamera(elastisnap(transitionFrom.current, transitionTo.current, frame + 1));
        setFrame(frame + 1);
      }
    }, Math.max(0, clockStart.current + (frame + 1) * 1000 / film.fps - performance.now()));
    return () => clearTimeout(timer);
  }, [mode, finished, frame, index, film, transition, limit]);

  function update(patch: Partial<Shot>) {
    setFilm(current => ({ ...current, shots: current.shots.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  }
  function updateMark(i: number, patch: Partial<FilmMark>) {
    setFilm(current => ({ ...current, shots: current.shots.map((item, j) => j === index
      ? { ...item, marks: item.marks.map((mark, k) => k === i ? { ...mark, ...patch } : mark) } : item) }));
  }

  function placement(mark: FilmMark) {
    if (mark.anchor === 'camera') return { x: (mark.x - options.camera.pan.x) / options.camera.zoom,
      y: (mark.y - options.camera.pan.y) / options.camera.zoom };
    if (mark.anchor === 'lip') {
      const anchor = mark.choice ? baseLip.current : options.lip;
      return { x: anchor.x + mark.x, y: anchor.y + mark.y };
    }
    return mark;
  }
  const choiceRect = (mark: FilmMark) => {
    const point = placement(mark);
    return { x: point.x - 21, y: point.y - 21, width: 42, height: 42 };
  };
  const holding = mode === 'play' && shot.advance === 'choice' && frame >= limit && !finished;
  function checkChoice() {
    if (!holding) return;
    const answer = shot.marks.find(mark => mark.choice && options.choicePoints.some(({ part, point, radius }) =>
      (mark.parts ?? ['hands', 'feet', 'head']).includes(part) &&
      circleRectOverlap(point, radius, choiceRect(mark)) > 0.1));
    if (!answer) return;
    if (editorDraft.current && !answer.next && !shot.next && index === film.shots.length - 1) {
      close();
      live.current.onOpeningChoice();
    } else advance(answer.next ?? shot.next);
  }


  const overlay = mode === 'off' ? null : <g data-film-overlay>
    {shot.marks.map((mark, i) => {
      const point = placement(mark);
      return <g key={i} transform={`translate(${point.x} ${point.y})`}
        pointerEvents={mode === 'edit' ? 'all' : 'none'}
        style={{ cursor: mode === 'edit' ? 'move' : undefined }}
        onPointerDown={event => {
          if (mode !== 'edit') return;
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          markDrag.current = { index: i, x: event.clientX, y: event.clientY, mark };
          setSelectedMark(i);
        }}
        onPointerMove={event => {
          const drag = markDrag.current;
          if (!drag || drag.index !== i) return;
          event.stopPropagation();
          const scale = mark.anchor === 'camera' ? 1 : options.camera.zoom;
          updateMark(i, { x: drag.mark.x + (event.clientX - drag.x) / scale, y: drag.mark.y + (event.clientY - drag.y) / scale });
        }}
        onLostPointerCapture={() => { markDrag.current = null; }}
        onDoubleClick={event => { if (mode === 'edit') { event.stopPropagation(); setEditingText(true); } }}>
        {mark.choice && <rect x={-21} y={-21} width={42} height={42} fill="transparent" stroke="currentColor" />}
        <text textAnchor="middle" dominantBaseline="central" fill={shot.intertitle ? '#17121a' : '#4b2359'}
          fontSize={mark.choice ? 30 : shot.intertitle ? 4 : 13} className="font-typewriter">
          {mark.text}{mark.ellipsis ? '.'.repeat(Math.floor(frame / 8) % 4) : ''}
        </text>
      </g>;
    })}
  </g>;

  function save() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(film, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'journey-film.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  const mark = shot.marks[selectedMark];
  const controls = mode === 'off' ? null : <section data-film-frame={frame} data-film-shot={shot.id} aria-label="Animation Table" className="shrink-0 bg-[#201328] px-3 py-2 text-xs text-white">
    <div className="flex flex-wrap items-center gap-3">
      <button onClick={() => {
        if (mode === 'play') {
          const point = editPosition.current;
          select(film, point.index);
          setFrame(point.frame);
          setMode('edit');
        } else {
          editPosition.current = { index, frame };
          select(film, index, true);
          setMode('play');
        }
      }}>{mode === 'play' ? 'Edit' : 'Play'}</button>
      <button onClick={close}>Close film</button>
      <button onClick={() => { const blank: Film = { version: 1, fps: 24, shots: [newShot()] }; setFilm(blank); setMode('edit'); select(blank, 0); }}>New film</button>
      <label>Open <input type="file" accept=".json,application/json" className="max-w-40" onChange={async event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        try {
          const imported = parseFilm(await file.text(), live.current.readPose());
          setFilm(imported); setMode('edit'); select(imported, 0); setStatus('');
        } catch (error) { setStatus(error instanceof Error ? error.message : 'Unable to open film'); }
      }} /></label>
      <button onClick={save}>Save film</button>
      <button onClick={() => void navigator.clipboard.writeText(JSON.stringify(film, null, 2)).catch(() => setStatus('Clipboard unavailable'))}>Copy JSON</button>
      <span role="status">{status || (finished ? 'Preview complete' : holding ? 'Waiting for an answer' : '')}</span>
    </div>
    <div aria-label="Shots" className="my-2 flex gap-2 overflow-auto">
      {film.shots.map((item, i) => <button key={item.id} draggable={mode === 'edit'}
        onDragStart={() => { stripDrag.current = i; }}
        onDragEnd={() => { stripDrag.current = null; }}
        onDragOver={event => event.preventDefault()}
        onDrop={() => {
          const from = stripDrag.current;
          if (from === null) return;
          const shots = [...film.shots];
          shots.splice(i, 0, shots.splice(from, 1)[0]);
          const next = { ...film, shots };
          setFilm(next); select(next, i);
        }}
        aria-pressed={i === index} onClick={() => { setMode('edit'); select(film, i); }}
        className="min-w-24 border border-white/30 p-1 aria-pressed:border-emerald-300">
        <span className="block">{item.intertitle ? '◉' : '◇'} {item.title}</span>{item.frames}f
      </button>)}
      <button onClick={() => { const next = { ...film, shots: [...film.shots, newShot()] }; setFilm(next); setMode('edit'); select(next, next.shots.length - 1); }}>Add shot</button>
    </div>
    {mode === 'edit' && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 [&_input]:bg-[#392a42] [&_select]:bg-[#392a42]">
      <label>Shot <input value={shot.title} onChange={event => update({ title: event.target.value })} /></label>
      <button type="button" title="Drag horizontally to trim the selected shot" aria-label="Trim shot duration"
        className="cursor-ew-resize touch-none border border-white/30 px-1"
        onPointerDown={event => {
          resizeShot.current = { x: event.clientX, frames: shot.frames };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          const start = resizeShot.current;
          if (start) update({ frames: Math.max(1, start.frames + Math.round((event.clientX - start.x) / 4)) });
        }}
        onLostPointerCapture={() => { resizeShot.current = null; }}>↔</button>
      <label>Frames <input className="w-16" type="number" min={1} value={shot.frames} onChange={event => update({ frames: Math.max(1, Math.round(Number(event.target.value) || 1)) })} /></label>
      <button onClick={() => setFrame(value => Math.max(0, value - 1))}>− frame</button>
      <span>{frame}</span><button onClick={() => setFrame(value => Math.min(shot.frames, value + 1))}>+ frame</button>
      <button onClick={() => {
        const shots = [...film.shots];
        shots.splice(index + 1, 0, { ...structuredClone(shot), id: newShot().id, title: shot.title + ' copy' });
        const next = { ...film, shots }; setFilm(next); select(next, index + 1);
      }}>Duplicate shot</button>
      <button disabled={film.shots.length === 1} onClick={() => {
        const shots = film.shots.filter(item => item.id !== shot.id).map(item =>
          ({ ...item, next: item.next === shot.id ? undefined : item.next,
            marks: item.marks.map(entry => entry.next === shot.id ? { ...entry, next: undefined } : entry) }));
        const next = { ...film, shots }; setFilm(next); select(next, Math.min(index, shots.length - 1));
      }}>Delete shot</button>
      <button onClick={() => update({ pose: structuredClone(options.readPose()) })}>Capture Pose</button>
      <label>Camera <select value={shot.framing} onChange={event => {
        const framing = event.target.value as Shot['framing'];
        update({ framing, camera: undefined });
        options.writeCamera(compose({ ...shot, framing, camera: undefined }));
      }}><option value="puppet">Whole Puppet</option><option value="lip">Faceplate</option><option value="head">Skull</option></select></label>
      <button onClick={() => update({ camera: options.camera })}>Capture Camera</button>
      <label><input type="checkbox" checked={shot.intertitle} onChange={event => update({ intertitle: event.target.checked })} /> Intertitle</label>
      <label>Transition <select value={shot.transition} onChange={event => update({ transition: event.target.value as Shot['transition'] })}><option value="cut">Cut</option><option value="elastisnap">Elastisnap</option></select></label>
      <label>Advance <select value={shot.advance} onChange={event => update({ advance: event.target.value as Shot['advance'] })}><option value="time">After time</option><option value="choice">On answer overlap</option></select></label>
      <label>Next <select value={shot.next ?? ''} onChange={event => update({ next: event.target.value || undefined })}><option value="">Next in strip</option>{film.shots.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      <button onClick={() => { setSelectedMark(shot.marks.length); update({ marks: [...shot.marks, { text: 'Title', anchor: 'lip', x: 0, y: 0 }] }); setEditingText(true); }}>Add text</button>
      {mark && <>
        <label>Text <input key={`${shot.id}/${selectedMark}/${editingText}`} autoFocus={editingText} value={mark.text} onChange={event => updateMark(selectedMark, { text: event.target.value })} /></label>
        <label>Anchor <select value={mark.anchor} onChange={event => updateMark(selectedMark, { anchor: event.target.value as FilmMark['anchor'] })}><option value="lip">Faceplate</option><option value="stage">Stage</option><option value="camera">Camera</option></select></label>
        <label><input type="checkbox" checked={Boolean(mark.ellipsis)} onChange={event => updateMark(selectedMark, { ellipsis: event.target.checked })} /> Animated ellipsis</label>
        <label><input type="checkbox" checked={Boolean(mark.choice)} onChange={event => updateMark(selectedMark, { choice: event.target.checked })} /> Choice</label>
        {mark.choice && <>
          {(['hands', 'feet', 'head'] as const).map(part => {
            const parts = mark.parts ?? ['hands', 'feet', 'head'];
            return <label key={part}><input type="checkbox" checked={parts.includes(part)} onChange={event =>
              updateMark(selectedMark, { parts: event.target.checked ? [...parts, part] : parts.filter(item => item !== part) })} /> {part}</label>;
          })}
          <label>Answer destination <select value={mark.next ?? ''} onChange={event =>
            updateMark(selectedMark, { next: event.target.value || undefined })}>
            <option value="">Use shot destination</option>
            {film.shots.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
        </>}
        <button onClick={() => { update({ marks: shot.marks.filter((_, i) => i !== selectedMark) }); setSelectedMark(0); }}>Remove text</button>
      </>}
    </div>}
  </section>;
  return { controls, overlay, open, close, checkChoice, mode, holding, intertitle: mode !== 'off' && shot.intertitle };
}
