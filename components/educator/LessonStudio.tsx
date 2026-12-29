'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Volume2,
  Square,
  X,
  RotateCcw,
} from 'lucide-react';
import { lessons, type Lesson } from './lessons';
import './studio.css';

function Blackboard({ id }: { id: string }) {
  return (
    <span className={`lesson-board ${id}`} aria-hidden="true">
      {id === 'function' && (
        <svg className="lesson-visual" viewBox="0 0 360 160" role="presentation">
          <defs>
            <pattern id="graph-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M24 0H0V24" fill="none" stroke="#19798a" strokeOpacity=".12" />
            </pattern>
          </defs>
          <rect width="360" height="160" rx="8" fill="#e8f1f3" />
          <rect width="360" height="160" fill="url(#graph-grid)" />
          <path d="M48 20V138H323M56 122 315 34" fill="none" stroke="#829a9e" strokeWidth="2" />
          <path
            d="M74 116 126 98 179 80 232 62 286 44"
            fill="none"
            stroke="#13818d"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <circle cx="126" cy="98" r="6" fill="#e49c67" stroke="white" strokeWidth="3" />
          <circle cx="232" cy="62" r="6" fill="#e49c67" stroke="white" strokeWidth="3" />
          <text
            x="242"
            y="126"
            fill="#18515a"
            fontSize="24"
            fontFamily="Georgia,serif"
            fontStyle="italic"
          >
            y = 2x + 1
          </text>
        </svg>
      )}
      {id === 'text' && (
        <svg className="lesson-visual" viewBox="0 0 360 160" role="presentation">
          <defs>
            <linearGradient id="sky-wash" x2="0" y2="1">
              <stop stopColor="#e8dfc8" />
              <stop offset="1" stopColor="#e9f0e6" />
            </linearGradient>
          </defs>
          <rect width="360" height="160" rx="8" fill="url(#sky-wash)" />
          <circle cx="278" cy="43" r="18" fill="#dc865b" />
          <path d="M0 102 56 66l42 28 60-46 59 57 43-33 52 37 48-32v83H0z" fill="#8ca99a" />
          <path d="m0 126 55-31 48 30 49-25 49 34 59-32 45 24 55-27v61H0z" fill="#527a72" />
          <path
            d="M135 118v-24m-9 11 9-12 10 13"
            stroke="#f3ead8"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <text x="22" y="34" fill="#31554d" fontSize="20" fontFamily="KaiTi,serif">
            青山多妩媚
          </text>
        </svg>
      )}
      {id === 'inertia' && (
        <svg className="lesson-visual" viewBox="0 0 360 160" role="presentation">
          <rect width="360" height="160" rx="8" fill="#e3f1ef" />
          <path d="M0 118H360" stroke="#6d9695" strokeWidth="3" />
          <path d="M0 128H360M0 138H360" stroke="#a6c5bf" strokeWidth="2" strokeDasharray="7 8" />
          <path d="M95 90h133l27 24H79z" fill="#187d87" />
          <path d="m120 90 23-32h48l25 32" fill="#2f8b90" />
          <path d="M146 64h39v25h-57z" fill="#e5f0ed" />
          <circle cx="113" cy="117" r="15" fill="#284b54" />
          <circle cx="222" cy="117" r="15" fill="#284b54" />
          <circle cx="113" cy="117" r="6" fill="#d6e6e2" />
          <circle cx="222" cy="117" r="6" fill="#d6e6e2" />
          <path
            d="M266 80h55m-14-13 14 13-14 13"
            fill="none"
            stroke="#dd9364"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <text
            x="24"
            y="38"
            fill="#31575b"
            fontSize="18"
            fontFamily="Georgia,serif"
            fontStyle="italic"
          >
            mass · motion
          </text>
        </svg>
      )}
    </span>
  );
}

function Rehearsal({
  lesson,
  onClose,
  onAdapt,
}: {
  lesson: Lesson;
  onClose: () => void;
  onAdapt: (lesson: Lesson) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState<number>();
  const [revealed, setRevealed] = useState(false);
  const [reading, setReading] = useState(false);
  const [speechError, setSpeechError] = useState(false);
  const speech = useRef<SpeechSynthesisUtterance | null>(null);

  function stopReading() {
    if (!speech.current) return;
    speech.current = null;
    window.speechSynthesis.cancel();
  }

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => {
      stopReading();
      modal.close();
    };
  }, []);

  function listen() {
    if (reading) {
      stopReading();
      setReading(false);
      return;
    }
    setSpeechError(false);
    const voice = new SpeechSynthesisUtterance(lesson.talk);
    voice.lang = 'zh-CN';
    voice.rate = 0.95;
    const finish = (event: SpeechSynthesisEvent) => {
      if (speech.current !== voice) return;
      speech.current = null;
      setReading(false);
      setSpeechError(event.type === 'error');
    };
    voice.onend = finish;
    voice.onerror = finish;
    speech.current = voice;
    setReading(true);
    window.speechSynthesis.speak(voice);
  }

  function move(next: number) {
    stopReading();
    setReading(false);
    setStep(next);
    dialog.current?.scrollTo(0, 0);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="lesson-heading"
      className="rehearsal"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <article>
        <header>
          <span>
            {lesson.subject} · {lesson.focus}
          </span>
          <button type="button" aria-label="关闭课例" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <h2 id="lesson-heading">{lesson.title}</h2>
        <nav aria-label="试讲环节">
          {['课堂追问', '示范讲解', '当堂检测'].map((label, index) => (
            <button
              type="button"
              key={label}
              aria-current={step === index ? 'step' : undefined}
              onClick={() => move(index)}
            >
              {label}
            </button>
          ))}
        </nav>
        <section key={step} aria-live="polite">
          {step === 0 && (
            <>
              <p>{lesson.question}</p>
              {lesson.options.map(([option], index) => (
                <button
                  type="button"
                  className="lesson-option"
                  key={option}
                  aria-pressed={choice === index}
                  onClick={() => setChoice(index)}
                >
                  {option}
                </button>
              ))}
              {choice !== undefined && <aside>{lesson.options[choice][1]}</aside>}
            </>
          )}
          {step === 1 && (
            <>
              <strong>{lesson.board}</strong>
              <p>{lesson.talk}</p>
              {'speechSynthesis' in window && (
                <button type="button" onClick={listen}>
                  {reading ? <Square size={15} /> : <Volume2 size={16} />}
                  {reading ? '停止朗读' : '听示范'}
                </button>
              )}
              {speechError && <aside>设备暂时无法朗读中文，请查看上方讲稿。</aside>}
            </>
          )}
          {step === 2 && (
            <>
              <p>{lesson.check}</p>
              <button
                type="button"
                className="lesson-option"
                aria-expanded={revealed}
                onClick={() => setRevealed(!revealed)}
              >
                {revealed ? '收起' : '查看'}判断依据
              </button>
              {revealed && <aside>{lesson.evidence}</aside>}
            </>
          )}
        </section>
        <footer>
          <button type="button" disabled={!step} onClick={() => move(step - 1)}>
            <ChevronLeft size={15} />
            上一步
          </button>
          {step < 2 ? (
            <button type="button" onClick={() => move(step + 1)}>
              下一步
              <ChevronRight size={15} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setChoice(undefined);
                setRevealed(false);
                move(0);
              }}
            >
              <RotateCcw size={15} />
              重试
            </button>
          )}
          <button
            type="button"
            className="lesson-adapt"
            onClick={() => {
              onClose();
              onAdapt(lesson);
            }}
          >
            带入备课
            <ArrowUpRight size={16} />
          </button>
        </footer>
      </article>
    </dialog>
  );
}

export function LessonStudio({
  onAdapt,
  disabled,
}: {
  onAdapt: (lesson: Lesson) => void;
  disabled: boolean;
}) {
  const [active, setActive] = useState<Lesson>();
  return (
    <section className="lesson-studio" aria-label="课例研习">
      <h2>课例研习</h2>
      <div className="lesson-shelf">
        {lessons.map((lesson) => (
          <button
            type="button"
            key={lesson.id}
            disabled={disabled}
            onClick={() => setActive(lesson)}
            aria-haspopup="dialog"
          >
            <Blackboard id={lesson.illustration} />
            <small>
              {lesson.subject} · {lesson.focus}
            </small>
            <span>
              {lesson.title}
              <ArrowUpRight size={16} />
            </span>
          </button>
        ))}
      </div>
      {active && (
        <Rehearsal lesson={active} onAdapt={onAdapt} onClose={() => setActive(undefined)} />
      )}
    </section>
  );
}
