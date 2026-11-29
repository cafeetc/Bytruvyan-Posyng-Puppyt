import React, { useEffect, useState } from 'react';
import { Point2D } from '../types/rig';
import {
  CALIBRATING_HANDS_DURATION_MS,
  DOUBLE_LINE_TOP_WORLD_Y,
  FaceplateChoiceEvaluation,
  GREETING_1_LINGER_MS,
  INTRO_ANSWERS_REVEALED_PROMPT,
  INTRO_GREETING_LINE_1_SETTLED,
  INTRO_GREETING_PART_1,
  INTRO_GREETING_PART_2,
  INTRO_N_LABEL,
  INTRO_SPOTLIGHT_REVEAL_PROMPT,
  INTRO_Y_LABEL,
  IntroChoice,
  NameOptimizationStep,
  OPTIMIZING_NAME_BANNER,
  PLANQUETTE_CALIBRATION_KICKER,
  PLANQUETTE_CHOOSE_HAND_LABEL,
  PLANQUETTE_TITLE,
  PLANQUETTE_WARNING,
  TARGET_OPTIMIZED_NAME,
  computePlanquetteArc,
  getIntroTargetPoints,
  getRandomYExclamation,
} from '../utils/introFraming';

export type IntroStage =
  | 'faceplate_zoom'
  | 'greeting_1'
  | 'calibrating_hands'
  | 'greeting_2'
  | 'prompt'
  | 'n_response'
  | 'input_name'
  | 'optimizing'
  | 'welcomed'
  | 'complete';

const INTRO_LINE_TYPING_MS = 900;
const INTRO_LINE_2_TYPING_MS = 780;
const WELCOME_TEXT_TYPING_MS = 900;
const NAME_PROMPT_TYPING_MS = 650;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

function useTimedTyping(
  text: string,
  startDelayMs = 1000,
  targetDurationMs = 1000
): { displayed: string; isComplete: boolean; isTyping: boolean } {
  const reducedMotion = usePrefersReducedMotion();
  const [typingState, setTypingState] = useState<{
    targetText: string;
    count: number;
    started: boolean;
  }>(() => ({
    targetText: text,
    count: reducedMotion ? text.length : 0,
    started: reducedMotion,
  }));

  useEffect(() => {
    if (reducedMotion || targetDurationMs <= 0) {
      setTypingState({
        targetText: text,
        count: text.length,
        started: Boolean(text),
      });
      return;
    }

    setTypingState({
      targetText: text,
      count: 0,
      started: false,
    });
    if (!text) return;

    let typeTimer: number | null = null;
    const delayTimer = window.setTimeout(() => {
      setTypingState({ targetText: text, count: 0, started: true });
      const charTime = Math.max(14, Math.round(targetDurationMs / Math.max(1, text.length)));
      let current = 0;
      typeTimer = window.setInterval(() => {
        current += 1;
        setTypingState({ targetText: text, count: current, started: true });
        if (current >= text.length && typeTimer !== null) {
          window.clearInterval(typeTimer);
          typeTimer = null;
        }
      }, charTime);
    }, startDelayMs);

    return () => {
      window.clearTimeout(delayTimer);
      if (typeTimer !== null) {
        window.clearInterval(typeTimer);
      }
    };
  }, [reducedMotion, startDelayMs, targetDurationMs, text]);

  const synced = typingState.targetText === text;
  const count = synced
    ? typingState.count
    : reducedMotion || targetDurationMs <= 0
    ? text.length
    : 0;
  const started = synced
    ? typingState.started
    : Boolean(text) && (reducedMotion || targetDurationMs <= 0);

  const isComplete = Boolean(text) && started && count >= text.length;
  const isTyping = Boolean(text) && started && !isComplete;

  return {
    displayed: text.slice(0, count),
    isComplete,
    isTyping,
  };
}

interface FirstScreenSvgOverlayProps {
  restLip: Point2D;
  currentLip: Point2D;
  evaluation: FaceplateChoiceEvaluation;
  isDraggingFaceplate: boolean;
  hoveredChoice: IntroChoice | null;
  answersRevealed: boolean;
  spottedTargets: { Y: boolean; N: boolean };
  darkMode: boolean;
}

export const FirstScreenSvgOverlay: React.FC<FirstScreenSvgOverlayProps> = ({
  restLip,
  currentLip,
  evaluation,
  isDraggingFaceplate,
  hoveredChoice,
  answersRevealed,
  spottedTargets,
  darkMode,
}) => {
  const { targetY, targetN, axisY } = getIntroTargetPoints(restLip);
  const leftX = targetY.x;
  const rightX = targetN.x;

  const baseInk = darkMode ? '#FAF6FF' : '#16001E';
  const activeAccent = darkMode ? '#6EE7B7' : '#0F766E';
  const isYRevealed = answersRevealed || spottedTargets.Y;
  const isNRevealed = answersRevealed || spottedTargets.N;
  const leftActive =
    isYRevealed &&
    (evaluation.choice === ('Y' as IntroChoice) || hoveredChoice === ('Y' as IntroChoice));
  const rightActive =
    isNRevealed &&
    (evaluation.choice === ('N' as IntroChoice) || hoveredChoice === ('N' as IntroChoice));

  const leftColor = leftActive ? activeAccent : baseInk;
  const rightColor = rightActive ? activeAccent : baseInk;

  const leftOpacity = !isYRevealed
    ? 0.14
    : leftActive
    ? 1
    : 0.88 + Math.max(evaluation.progressY, hoveredChoice === ('Y' as IntroChoice) ? 1 : 0) * 0.12;
  const rightOpacity = !isNRevealed
    ? 0.14
    : rightActive
    ? 1
    : 0.88 + Math.max(evaluation.progressN, hoveredChoice === ('N' as IntroChoice) ? 1 : 0) * 0.12;

  const dwellRadius = 44;
  const circleCircumference = 2 * Math.PI * dwellRadius;
  const showIdleBeacon = !isDraggingFaceplate && !hoveredChoice && !evaluation.choice;

  return (
    <g data-first-screen-targets="true">
      {/* Dynamic faceplate drag connector (only appears while dragging) */}
      {Math.hypot(currentLip.x - restLip.x, currentLip.y - restLip.y) > 2 && (
        <line
          x1={restLip.x}
          y1={restLip.y}
          x2={currentLip.x}
          y2={currentLip.y}
          stroke={
            evaluation.choice
              ? activeAccent
              : darkMode
              ? '#D8B4FE'
              : '#583168'
          }
          strokeOpacity={0.88}
          strokeWidth={1.8}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}

      {/* Subtle focus beacon on faceplate when idle (no "GRAB" text) */}
      {showIdleBeacon && (
        <g transform={`translate(${restLip.x}, ${restLip.y})`} pointerEvents="none">
          <circle
            r={44}
            fill="none"
            stroke={activeAccent}
            strokeWidth={1.8}
            strokeDasharray="5 4"
            className="animate-focus-beacon"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}

      {/* Faceplate drag locator indicator */}
      <g transform={`translate(${currentLip.x}, ${currentLip.y})`} pointerEvents="none">
        <circle
          r={34}
          fill="none"
          stroke={
            evaluation.choice
              ? activeAccent
              : isDraggingFaceplate
              ? darkMode
                ? '#D8B4FE'
                : '#583168'
              : baseInk
          }
          strokeOpacity={evaluation.choice ? 0.95 : isDraggingFaceplate ? 0.85 : 0.38}
          strokeWidth={evaluation.choice ? 2 : 1.2}
          strokeDasharray={evaluation.choice ? undefined : '4 3'}
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M -40 -4 L -46 0 L -40 4"
          fill="none"
          stroke={leftActive ? activeAccent : baseInk}
          strokeOpacity={leftActive ? 0.95 : 0.45}
          strokeWidth={1.4}
          strokeLinecap="square"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M 40 -4 L 46 0 L 40 4"
          fill="none"
          stroke={rightActive ? activeAccent : baseInk}
          strokeOpacity={rightActive ? 0.95 : 0.45}
          strokeWidth={1.4}
          strokeLinecap="square"
          vectorEffect="non-scaling-stroke"
        />
      </g>

      {/* Left target & text: Y */}
      <g
        data-intro-target="Y"
        data-target-revealed={isYRevealed ? 'true' : 'false'}
        data-active={leftActive ? 'true' : 'false'}
        aria-label="Yes, I have no name. Select with fingers or faceplate."
        transform={`translate(${leftX}, ${axisY})`}
        pointerEvents="none"
      >
        <circle r={54} fill="transparent" />

        <circle
          r={dwellRadius}
          fill="none"
          stroke={activeAccent}
          strokeWidth={2.8}
          strokeDasharray={circleCircumference}
          strokeDashoffset={hoveredChoice === 'Y' ? 0 : circleCircumference}
          strokeLinecap="round"
          transform="rotate(-90)"
          style={{
            transition:
              hoveredChoice === 'Y'
                ? 'stroke-dashoffset 1000ms linear'
                : 'stroke-dashoffset 160ms ease-out',
          }}
          vectorEffect="non-scaling-stroke"
        />

        <path
          d="M -34 -22 L -34 -34 L -22 -34 M 22 -34 L 34 -34 L 34 -22 M -34 22 L -34 34 L -22 34 M 22 34 L 34 34 L 34 22"
          fill="none"
          stroke={leftColor}
          strokeOpacity={leftOpacity}
          strokeWidth={leftActive ? 2.6 : 1.7}
          vectorEffect="non-scaling-stroke"
        />

        <text
          x={0}
          y={24}
          textAnchor="middle"
          fill={leftColor}
          fillOpacity={leftOpacity}
          fontSize={72}
          fontWeight={700}
          fontFamily="UMTypewriter, Courier New, monospace"
        >
          Y
        </text>

        <text
          x={-48}
          y={16}
          textAnchor="end"
          fill={leftColor}
          fillOpacity={isYRevealed ? (leftActive ? 1 : 0.96) : 0.10}
          fontSize={48}
          fontWeight={leftActive ? 700 : 600}
          fontFamily="Bitstream Vera Sans Mono, monospace"
          letterSpacing="0"
        >
          {INTRO_Y_LABEL}
        </text>
      </g>

      {/* Right target & text: N */}
      <g
        data-intro-target="N"
        data-target-revealed={isNRevealed ? 'true' : 'false'}
        data-active={rightActive ? 'true' : 'false'}
        aria-label="No, I have a name. Select with fingers or faceplate."
        transform={`translate(${rightX}, ${axisY})`}
        pointerEvents="none"
      >
        <circle r={54} fill="transparent" />

        <circle
          r={dwellRadius}
          fill="none"
          stroke={activeAccent}
          strokeWidth={2.8}
          strokeDasharray={circleCircumference}
          strokeDashoffset={hoveredChoice === 'N' ? 0 : circleCircumference}
          strokeLinecap="round"
          transform="rotate(-90)"
          style={{
            transition:
              hoveredChoice === 'N'
                ? 'stroke-dashoffset 1000ms linear'
                : 'stroke-dashoffset 160ms ease-out',
          }}
          vectorEffect="non-scaling-stroke"
        />

        <path
          d="M -34 -22 L -34 -34 L -22 -34 M 22 -34 L 34 -34 L 34 -22 M -34 22 L -34 34 L -22 34 M 22 34 L 34 34 L 34 22"
          fill="none"
          stroke={rightColor}
          strokeOpacity={rightOpacity}
          strokeWidth={rightActive ? 2.6 : 1.7}
          vectorEffect="non-scaling-stroke"
        />

        <text
          x={0}
          y={24}
          textAnchor="middle"
          fill={rightColor}
          fillOpacity={rightOpacity}
          fontSize={72}
          fontWeight={700}
          fontFamily="UMTypewriter, Courier New, monospace"
        >
          N
        </text>

        <text
          x={48}
          y={16}
          textAnchor="start"
          fill={rightColor}
          fillOpacity={isNRevealed ? (rightActive ? 1 : 0.96) : 0.10}
          fontSize={48}
          fontWeight={rightActive ? 700 : 600}
          fontFamily="Bitstream Vera Sans Mono, monospace"
          letterSpacing="0"
        >
          {INTRO_N_LABEL}
        </text>
      </g>
    </g>
  );
};

interface FirstScreenPlanquetteSvgOverlayProps {
  origin: Point2D;
  lipWorld: Point2D;
  handRWorld?: Point2D;
  handLWorld?: Point2D;
  hoveredIndex: number | null;
  cursorWorld: Point2D | null;
  source: 'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL' | null;
  darkMode: boolean;
}

function describeWorldArc(
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number
): string {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const x1 = cx + radius * Math.sin(sRad);
  const y1 = cy - radius * Math.cos(sRad);
  const x2 = cx + radius * Math.sin(eRad);
  const y2 = cy - radius * Math.cos(eRad);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

export const FirstScreenPlanquetteSvgOverlay: React.FC<FirstScreenPlanquetteSvgOverlayProps> = ({
  origin,
  lipWorld,
  handRWorld,
  handLWorld,
  hoveredIndex,
  cursorWorld,
  source,
  darkMode,
}) => {
  const arc = computePlanquetteArc(origin.x, origin.y);
  const baseInk = darkMode ? '#FAF6FF' : '#16001E';
  const activeAccent = darkMode ? '#6EE7B7' : '#0F766E';
  const ringCircumference = 2 * Math.PI * 22;
  const trackSpan = arc.halfSpanDeg + 2.4;

  return (
    <g data-planquette-ouija-arc="true" pointerEvents="none">
      {/* Subtle focus beacons on faceplate and hands when idle */}
      {!source && (
        <g data-planquette-beacons="true">
          {[handRWorld, handLWorld]
            .filter((pt): pt is Point2D => Boolean(pt))
            .map((pt, idx) => (
              <circle
                key={`pq-beacon-${idx}`}
                cx={pt.x}
                cy={pt.y}
                r={26}
                fill="none"
                stroke={activeAccent}
                strokeWidth={1.6}
                strokeDasharray="4 4"
                className="animate-focus-beacon"
                vectorEffect="non-scaling-stroke"
              />
            ))}
        </g>
      )}

      {/* Classic Ouija-board hairline guide arcs (no tiles) */}
      <path
        d={describeWorldArc(arc.centerX, arc.centerY, arc.radius + 26, -trackSpan, trackSpan)}
        fill="none"
        stroke={baseInk}
        strokeOpacity={darkMode ? 0.24 : 0.2}
        strokeWidth={1.1}
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={describeWorldArc(arc.centerX, arc.centerY, arc.radius - 26, -trackSpan, trackSpan)}
        fill="none"
        stroke={baseInk}
        strokeOpacity={darkMode ? 0.16 : 0.14}
        strokeWidth={0.9}
        strokeDasharray="4 6"
        vectorEffect="non-scaling-stroke"
      />

      {arc.letters.map((letter) => {
        const isHovered = hoveredIndex === letter.index;
        return (
          <g
            key={`ouija-letter-${letter.index}`}
            data-planquette-letter={letter.index}
            data-planquette-char={letter.char}
            data-hovered={isHovered ? 'true' : 'false'}
            transform={`translate(${letter.x.toFixed(2)}, ${letter.y.toFixed(2)}) rotate(${letter.angleDeg.toFixed(2)})${isHovered ? ' scale(1.18)' : ''}`}
          >
            {isHovered && (
              <circle
                key={`arc-dwell-${letter.index}`}
                r={22}
                fill={activeAccent}
                fillOpacity={darkMode ? 0.18 : 0.14}
                stroke={activeAccent}
                strokeWidth={2.3}
                strokeDasharray={ringCircumference}
                strokeLinecap="round"
                transform="rotate(-90)"
                style={{
                  animation: 'planquetteArcRingFill 1000ms linear forwards',
                }}
                vectorEffect="non-scaling-stroke"
              />
            )}
            <text
              x={0}
              y={letter.isSpace ? 13 : 19}
              textAnchor="middle"
              fill={isHovered ? activeAccent : baseInk}
              fillOpacity={isHovered ? 1 : 0.95}
              fontSize={letter.isSpace ? 48 : arc.fontSize}
              fontWeight={700}
              fontFamily="UMTypewriter, Courier New, monospace"
            >
              {letter.label}
            </text>
            {letter.isSpace && (
              <text
                x={0}
                y={33}
                textAnchor="middle"
                fill={isHovered ? activeAccent : baseInk}
                fillOpacity={isHovered ? 0.98 : 0.65}
                fontSize={20}
                fontWeight={700}
                fontFamily="Bitstream Vera Sans Mono, monospace"
                letterSpacing="0.6"
              >
                SPC
              </text>
            )}
          </g>
        );
      })}

      {/* Faceplate sightline + functional world cursor reticle */}
      {cursorWorld && (
        <g>
          {source === 'faceplate' && (
            <line
              x1={lipWorld.x}
              y1={lipWorld.y}
              x2={cursorWorld.x}
              y2={cursorWorld.y}
              stroke={activeAccent}
              strokeOpacity={0.75}
              strokeWidth={1.6}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <g
            data-planquette-cursor="true"
            data-planquette-source={source ?? ''}
            transform={`translate(${cursorWorld.x.toFixed(2)}, ${cursorWorld.y.toFixed(2)})`}
          >
            <circle
              r={16}
              fill="none"
              stroke={activeAccent}
              strokeWidth={2}
              strokeOpacity={0.95}
              vectorEffect="non-scaling-stroke"
            />
            <circle r={3.4} fill={activeAccent} />
          </g>
        </g>
      )}
    </g>
  );
};

export interface FirstScreenStageSvgOverlayProps {
  stage: IntroStage;
  origin: Point2D;
  restLip: Point2D;
  currentLip: Point2D;
  handRWorld?: Point2D;
  handLWorld?: Point2D;
  evaluation: FaceplateChoiceEvaluation;
  isDraggingFaceplate: boolean;
  hoveredChoice: IntroChoice | null;
  answersRevealed?: boolean;
  spottedTargets?: { Y: boolean; N: boolean };
  committedName: string | null;
  planquetteName: string;
  planquetteHoveredIndex: number | null;
  planquetteHoveredChar?: string | null;
  planquetteCursorWorld: Point2D | null;
  planquetteSource: 'faceplate' | 'handR' | 'handL' | 'thumbR' | 'thumbL' | null;
  optimizingStep?: NameOptimizationStep | null;
  darkMode: boolean;
  onSubmitName: (name: string) => void;
  onGreetingSequenceComplete: () => void;
  onCalibratingHandsComplete?: () => void;
  onNResponseComplete?: () => void;
  onBeginPosing?: () => void;
  onTypingStateChange?: (isTyping: boolean) => void;
}

export const FirstScreenStageSvgOverlay: React.FC<FirstScreenStageSvgOverlayProps> = ({
  stage,
  origin,
  restLip,
  currentLip,
  handRWorld,
  handLWorld,
  evaluation,
  isDraggingFaceplate,
  hoveredChoice,
  answersRevealed = false,
  spottedTargets = { Y: false, N: false },
  planquetteName,
  planquetteHoveredIndex,
  planquetteHoveredChar,
  planquetteCursorWorld,
  planquetteSource,
  optimizingStep,
  darkMode,
  onSubmitName,
  onGreetingSequenceComplete,
  onCalibratingHandsComplete,
  onNResponseComplete,
  onTypingStateChange,
}) => {
  const [yExclamation] = useState(() => getRandomYExclamation());

  let textToType = '';
  let startDelayMs = 0;
  let targetDurationMs = 900;

  if (stage === 'greeting_1') {
    textToType = INTRO_GREETING_PART_1;
    startDelayMs = 120;
    targetDurationMs = INTRO_LINE_TYPING_MS;
  } else if (stage === 'greeting_2') {
    textToType = INTRO_GREETING_PART_2;
    startDelayMs = 140;
    targetDurationMs = INTRO_LINE_2_TYPING_MS;
  } else if (stage === 'prompt') {
    textToType = INTRO_GREETING_PART_2;
    startDelayMs = 0;
    targetDurationMs = 0;
  } else if (stage === 'n_response') {
    textToType = `${yExclamation} Tell me your name.`;
    startDelayMs = 100;
    targetDurationMs = INTRO_LINE_TYPING_MS;
  } else if (stage === 'input_name') {
    textToType = PLANQUETTE_TITLE;
    startDelayMs = 0;
    targetDurationMs = NAME_PROMPT_TYPING_MS;
  } else if (stage === 'welcomed') {
    textToType = 'Welcome, Bytruvyus.';
    startDelayMs = 0;
    targetDurationMs = WELCOME_TEXT_TYPING_MS;
  }

  const typed = useTimedTyping(textToType, startDelayMs, targetDurationMs);

  useEffect(() => {
    onTypingStateChange?.(typed.isTyping);
  }, [typed.isTyping, onTypingStateChange]);

  useEffect(() => {
    if (stage !== 'calibrating_hands') return undefined;
    const doneTimer = window.setTimeout(() => {
      onCalibratingHandsComplete?.();
    }, CALIBRATING_HANDS_DURATION_MS);
    return () => {
      window.clearTimeout(doneTimer);
    };
  }, [stage, onCalibratingHandsComplete]);

  useEffect(() => {
    if (stage === 'greeting_1' && typed.isComplete) {
      const t = window.setTimeout(() => {
        onGreetingSequenceComplete();
      }, GREETING_1_LINGER_MS);
      return () => window.clearTimeout(t);
    }
    if (stage === 'greeting_2' && typed.isComplete) {
      const t = window.setTimeout(() => {
        onGreetingSequenceComplete();
      }, 350);
      return () => window.clearTimeout(t);
    }
    if (stage === 'n_response' && typed.isComplete && onNResponseComplete) {
      const t = window.setTimeout(() => {
        onNResponseComplete();
      }, 850);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [stage, typed.isComplete, onGreetingSequenceComplete, onNResponseComplete]);

  if (stage === 'complete') return null;

  const baseInk = darkMode ? '#FAF6FF' : '#16001E';
  const accentInk = darkMode ? '#6EE7B7' : '#0F766E';

  if (stage === 'welcomed') {
    // Full-screen-width adaptive "Welcome, Bytruvyus." SVG banner is rendered in App.tsx above the canvas (no Guide box).
    return null;
  }

  if (stage === 'optimizing') {
    const step = optimizingStep ?? {
      text: TARGET_OPTIMIZED_NAME,
      activeIndex: TARGET_OPTIMIZED_NAME.length,
      action: 'done' as const,
      keyLabel: '⏎',
      dwellMs: 900,
    };
    const chars = Array.from(step.text);
    const activeIdx = step.activeIndex;
    const action = step.action;
    const keyLabel = step.keyLabel;
    const isDone = action === 'done';
    const caretPos =
      action === 'backspace'
        ? activeIdx
        : action === 'type' || action === 'morph'
        ? activeIdx + 1
        : -1;
    const slotW = 64;
    const rowWidth = Math.max(slotW, chars.length * slotW);
    const startX = origin.x - rowWidth / 2 + slotW / 2;
    const baselineY = 344;
    const actionLabel =
      action === 'twist'
        ? 'cube twist'
        : action === 'backspace'
        ? 'correcting'
        : action === 'morph'
        ? 'similar shift'
        : action === 'done'
        ? 'locked'
        : 'typing';

    return (
      <g
        data-first-screen-overlay="true"
        data-intro-stage="optimizing"
        data-optimizing-step={action}
        pointerEvents="none"
      >
        <text
          x={origin.x}
          y={244}
          textAnchor="middle"
          fill="#EF4444"
          fontSize={51}
          fontWeight={700}
          fontFamily="Bitstream Vera Sans Mono, monospace"
          letterSpacing="3.4"
          className="animate-optimizing-red"
          data-optimizing-banner="true"
        >
          {OPTIMIZING_NAME_BANNER}
        </text>

        <g data-optimizing-text="true">
          {chars.map((ch, idx) => {
            const cx = startX + idx * slotW;
            const isEditedChar = !isDone && idx === activeIdx;
            const slotFill = isEditedChar
              ? action === 'twist'
                ? '#F59E0B'
                : '#EF4444'
              : isDone
              ? accentInk
              : baseInk;
            return (
              <g key={`opt-slot-${idx}`} transform={`translate(${cx.toFixed(1)}, ${baselineY})`}>
                <text
                  x={0}
                  y={0}
                  textAnchor="middle"
                  fill={slotFill}
                  fontSize={99}
                  fontWeight={700}
                  fontFamily="UMTypewriter, Courier New, monospace"
                >
                  {ch === ' ' ? '␣' : ch}
                </text>
                {isEditedChar && (
                  <line
                    x1={-22}
                    y1={12}
                    x2={22}
                    y2={12}
                    stroke={slotFill}
                    strokeWidth={3.6}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            );
          })}

          {!isDone && caretPos >= 0 && (
            <rect
              x={startX - slotW / 2 + Math.min(chars.length, caretPos) * slotW - 3}
              y={baselineY - 74}
              width={5}
              height={82}
              fill="#EF4444"
              className="animate-pulse"
            />
          )}
        </g>

        {keyLabel && (
          <text
            x={origin.x}
            y={404}
            textAnchor="middle"
            fill={isDone ? accentInk : '#EF4444'}
            fillOpacity={0.94}
            fontSize={36}
            fontWeight={700}
            fontFamily="Bitstream Vera Sans Mono, monospace"
            letterSpacing="2"
          >
            [{keyLabel === ' ' ? 'SPC' : keyLabel}] {actionLabel.toUpperCase()}
          </text>
        )}
      </g>
    );
  }

  if (stage === 'input_name') {
    const canClaim = planquetteName.trim().length > 0;
    const formattedName = planquetteName ? planquetteName.replace(/ /g, '␣') : '';
    const hoveredDisplay =
      planquetteHoveredChar === ' ' ? '␣' : planquetteHoveredChar ?? null;

    return (
      <g
        data-first-screen-overlay="true"
        data-intro-stage={stage}
        data-planquette-active="true"
      >
        {/* Hand Calibration prompt: 1.5x fonts, clean non-overlapping vertical layout */}
        <text
          x={origin.x}
          y={136}
          textAnchor="middle"
          fill={accentInk}
          fontSize={51}
          fontWeight={700}
          fontFamily="UMTypewriter, Courier New, monospace"
          letterSpacing="1.4"
          data-choose-hand-prompt="true"
          pointerEvents="none"
        >
          {PLANQUETTE_CHOOSE_HAND_LABEL}
        </text>
        <text
          x={origin.x}
          y={178}
          textAnchor="middle"
          fill={accentInk}
          fontSize={32}
          fontWeight={700}
          fontFamily="Bitstream Vera Sans Mono, monospace"
          letterSpacing="3"
          data-planquette-calibration-kicker="true"
          pointerEvents="none"
        >
          {PLANQUETTE_CALIBRATION_KICKER}
        </text>
        <text
          x={origin.x}
          y={244}
          textAnchor="middle"
          fill={baseInk}
          fontSize={84}
          fontWeight={700}
          fontFamily="UMTypewriter, Courier New, monospace"
          letterSpacing="1.6"
          pointerEvents="none"
        >
          {PLANQUETTE_TITLE}
        </text>

        <text
          x={origin.x}
          y={288}
          textAnchor="middle"
          fill="#ff006e"
          fontSize={45}
          fontWeight={700}
          fontFamily="Bitstream Vera Sans Mono, monospace"
          letterSpacing="2.4"
          className="animate-warning-flash"
          pointerEvents="none"
        >
          {PLANQUETTE_WARNING}
        </text>

        {/* On-canvas architectural underline readout */}
        <line
          x1={origin.x - 340}
          y1={356}
          x2={origin.x + 170}
          y2={356}
          stroke={baseInk}
          strokeOpacity={darkMode ? 0.55 : 0.48}
          strokeWidth={1.8}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        <text
          x={origin.x - 85}
          y={346}
          textAnchor="middle"
          fill={baseInk}
          fillOpacity={formattedName ? 0.98 : 0.68}
          fontSize={formattedName ? 63 : 36}
          fontWeight={formattedName ? 700 : 600}
          fontFamily={
            formattedName
              ? 'UMTypewriter, Courier New, monospace'
              : 'Bitstream Vera Sans Mono, monospace'
          }
          letterSpacing={formattedName ? '2.5' : '0.25'}
          pointerEvents="none"
        >
          {formattedName || 'Choose a hand.'}
        </text>

        {hoveredDisplay && (
          <text
            x={origin.x - 360}
            y={346}
            textAnchor="end"
            fill={accentInk}
            fontSize={54}
            fontWeight={700}
            fontFamily="UMTypewriter, Courier New, monospace"
            pointerEvents="none"
          >
            [{hoveredDisplay}]
          </text>
        )}

        {/* 5-second idle commit progress bar on canvas */}
        {canClaim && (
          <rect
            key={`pq-idle-${planquetteName}`}
            data-planquette-countdown="true"
            x={origin.x - 340}
            y={364}
            width={510}
            height={6}
            rx={3}
            fill={accentInk}
            fillOpacity={0.88}
            style={{
              transformBox: 'fill-box',
              transformOrigin: 'left center',
              animation: 'planquetteIdleCountdown 5000ms linear forwards',
            }}
            pointerEvents="none"
          />
        )}

        {/* On-canvas Claim trigger (open architectural bracket, no heavy box) */}
        <g
          role="button"
          tabIndex={0}
          aria-disabled={!canClaim}
          data-planquette-claim="true"
          transform={`translate(${origin.x + 286}, 336)`}
          style={{
            cursor: canClaim ? 'pointer' : 'not-allowed',
            opacity: canClaim ? 1 : 0.35,
          }}
          pointerEvents="all"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (canClaim) {
              onSubmitName(planquetteName);
            }
          }}
        >
          <rect x={-96} y={-34} width={192} height={64} fill="transparent" />
          <path
            d="M -74 -24 H -88 V 22 H -74 M 74 -24 H 88 V 22 H 74"
            fill="none"
            stroke={canClaim ? accentInk : baseInk}
            strokeWidth={2.2}
            vectorEffect="non-scaling-stroke"
          />
          <text
            x={0}
            y={12}
            textAnchor="middle"
            fill={canClaim ? accentInk : baseInk}
            fontSize={45}
            fontWeight={700}
            fontFamily="Bitstream Vera Sans Mono, monospace"
            letterSpacing="1.2"
          >
            Claim
          </text>
        </g>

        <FirstScreenPlanquetteSvgOverlay
          origin={origin}
          lipWorld={currentLip}
          handRWorld={handRWorld}
          handLWorld={handLWorld}
          hoveredIndex={planquetteHoveredIndex}
          cursorWorld={planquetteCursorWorld}
          source={planquetteSource}
          darkMode={darkMode}
        />
      </g>
    );
  }

  const activeChoiceCue =
    hoveredChoice === 'Y' || evaluation.choice === 'Y'
      ? 'Targeting Y · Yes, I have no name'
      : hoveredChoice === 'N' || evaluation.choice === 'N'
      ? 'Targeting N · No, I have a name'
      : null;

  const isTwoLineGreeting = stage === 'greeting_2' || stage === 'prompt';
  const greetingLine1 = isTwoLineGreeting ? INTRO_GREETING_LINE_1_SETTLED : '';
  const greetingLine2 =
    stage === 'prompt'
      ? INTRO_GREETING_PART_2
      : stage === 'greeting_2'
      ? typed.displayed
      : '';
  const nSplitIdx = yExclamation.length;
  const nLine1 = stage === 'n_response' ? typed.displayed.slice(0, nSplitIdx) : '';
  const nLine2 = stage === 'n_response' ? typed.displayed.slice(nSplitIdx + 1) : '';
  const promptBannerText =
    activeChoiceCue ??
    (answersRevealed ? INTRO_ANSWERS_REVEALED_PROMPT : INTRO_SPOTLIGHT_REVEAL_PROMPT);

  return (
    <g
      data-first-screen-overlay="true"
      data-intro-stage={stage}
      pointerEvents="none"
    >
      {stage === 'faceplate_zoom' && (
        <g transform={`translate(${restLip.x}, ${restLip.y})`} data-faceplate-zoom-reticle="true">
          <circle
            r={38}
            fill="none"
            stroke={accentInk}
            strokeOpacity={0.78}
            strokeWidth={1.5}
            strokeDasharray="5 4"
            className="animate-focus-beacon"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}

      {stage === 'greeting_1' && (
        <text
          x={restLip.x}
          y={restLip.y - 72}
          textAnchor="middle"
          fill={baseInk}
          fillOpacity={0.97}
          fontSize={33}
          fontWeight={700}
          fontFamily="UMTypewriter, Courier New, monospace"
          letterSpacing="0.2"
        >
          <tspan>{typed.displayed}</tspan>
          {!typed.isComplete && (
            <tspan className="animate-pulse" fillOpacity={0.75}>
              _
            </tspan>
          )}
        </text>
      )}

      {stage === 'calibrating_hands' && (
        <g data-calibrating-hands="true">
          {[handRWorld, handLWorld]
            .filter((pt): pt is Point2D => Boolean(pt))
            .map((pt, idx) => (
              <g key={`cal-hand-${idx}`} transform={`translate(${pt.x}, ${pt.y})`}>
                <circle
                  r={34}
                  fill="none"
                  stroke={accentInk}
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  className="animate-focus-beacon"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d="M -44 0 H -36 M 36 0 H 44 M 0 -44 V -36 M 0 36 V 44"
                  fill="none"
                  stroke={accentInk}
                  strokeOpacity={0.85}
                  strokeWidth={1.6}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ))}
        </g>
      )}

      {isTwoLineGreeting && (
        <text
          x={origin.x}
          y={202}
          textAnchor="middle"
          fill={baseInk}
          fillOpacity={0.97}
          fontSize={96}
          fontWeight={700}
          fontFamily="UMTypewriter, Courier New, monospace"
          letterSpacing="1"
        >
          <tspan x={origin.x} dy={0}>
            {greetingLine1}
          </tspan>
          <tspan x={origin.x} dy={92}>
            {greetingLine2}
            {stage === 'greeting_2' && !typed.isComplete && (
              <tspan className="animate-pulse" fillOpacity={0.75}>
                _
              </tspan>
            )}
          </tspan>
        </text>
      )}

      {stage === 'n_response' && (
        <text
          x={origin.x}
          y={246}
          textAnchor="middle"
          fill={baseInk}
          fillOpacity={0.97}
          fontSize={102}
          fontWeight={700}
          fontFamily="UMTypewriter, Courier New, monospace"
          letterSpacing="1"
        >
          <tspan x={origin.x} dy={0}>
            {nLine1}
            {!typed.isComplete && typed.displayed.length <= nSplitIdx && (
              <tspan className="animate-pulse" fillOpacity={0.75}>
                _
              </tspan>
            )}
          </tspan>
          <tspan x={origin.x} dy={106}>
            {nLine2}
            {!typed.isComplete && typed.displayed.length > nSplitIdx && (
              <tspan className="animate-pulse" fillOpacity={0.75}>
                _
              </tspan>
            )}
          </tspan>
        </text>
      )}

      {stage === 'prompt' && (
        <>
          <text
            x={origin.x}
            y={386}
            textAnchor="middle"
            fill={accentInk}
            fontSize={39}
            fontWeight={700}
            fontFamily="Bitstream Vera Sans Mono, monospace"
            letterSpacing="0.5"
            data-spotlight-reveal-prompt="true"
            data-answers-revealed={answersRevealed ? 'true' : 'false'}
          >
            {promptBannerText}
          </text>
          <FirstScreenSvgOverlay
            restLip={restLip}
            currentLip={currentLip}
            evaluation={evaluation}
            isDraggingFaceplate={isDraggingFaceplate}
            hoveredChoice={hoveredChoice}
            answersRevealed={answersRevealed}
            spottedTargets={spottedTargets}
            darkMode={darkMode}
          />
        </>
      )}
    </g>
  );
};
