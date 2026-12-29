'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Atom,
  CircleHelp,
  Download,
  Expand,
  Pause,
  Play,
  RotateCcw,
  ScanLine,
  Split,
  Video,
} from 'lucide-react';
import { TickerTimerScene, type TickerTimerSettings } from './TickerTimerScene';
import './ticker-timer.css';
import './ticker-timer-fallback.css';

type Sample = { index: number; time: number; distanceCm: number; velocity: number };

export function TickerTimerLab() {
  const [acceleration, setAcceleration] = useState(1.2);
  const [frequency, setFrequency] = useState(50);
  const [playing, setPlaying] = useState(false);
  const [exploded, setExploded] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordMessage, setRecordMessage] = useState('');
  const sceneHost = useRef<HTMLDivElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<BlobPart[]>([]);

  const settings: TickerTimerSettings = { acceleration, frequency, playing, exploded, resetCount };
  const interval = 5 / frequency;
  const sampleCount = Math.min(12, Math.floor((elapsed + 1e-8) / interval));
  const samples = useMemo<Sample[]>(
    () =>
      Array.from({ length: sampleCount }, (_, index) => {
        const end = (index + 1) * interval;
        const start = index * interval;
        const position = (time: number) => 0.25 * time + 0.5 * acceleration * time * time;
        const distance = position(end) - position(start);
        return {
          index: index + 1,
          time: end,
          distanceCm: distance * 100,
          velocity: distance / interval,
        };
      }),
    [acceleration, interval, sampleCount],
  );
  const maxDistance = Math.max(1, ...samples.map((sample) => sample.distanceCm));

  function reset() {
    setPlaying(false);
    setElapsed(0);
    setResetCount((value) => value + 1);
  }

  function toggleRecording() {
    const active = recorder.current;
    if (active?.state === 'recording') {
      active.stop();
      setRecording(false);
      setRecordMessage('演示视频正在整理…');
      return;
    }
    const canvas = sceneHost.current?.querySelector('canvas');
    if (!canvas || typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      setRecordMessage('当前浏览器暂不支持画面录制。');
      return;
    }
    const stream = canvas.captureStream(30);
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    if (!mimeType) {
      setRecordMessage('当前浏览器暂不支持 WebM 视频编码。');
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    chunks.current = [];
    const nextRecorder = new MediaRecorder(stream, { mimeType });
    nextRecorder.ondataavailable = (event) => {
      if (event.data.size) chunks.current.push(event.data);
    };
    nextRecorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      const file = new Blob(chunks.current, { type: mimeType });
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = '打点计时器实验.webm';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setRecordMessage('演示视频已下载。');
    };
    nextRecorder.start(250);
    recorder.current = nextRecorder;
    setRecording(true);
    setRecordMessage('正在录制 3D 实验画面。');
  }

  return (
    <main className="ticker-lab">
      <div className="ticker-wrap">
        <header className="ticker-header">
          <div>
            <Link className="ticker-back" href="/workspace">
              <ArrowLeft size={15} />
              返回工作台
            </Link>
            <p className="ticker-kicker">
              <Atom size={15} />
              知序实验室 · 高中物理
            </p>
            <h1>打点计时器</h1>
            <p className="ticker-subtitle">让时间留下痕迹，再从纸带中读出速度的变化。</p>
          </div>
          <div className="ticker-outcome">
            <span>本次探究</span>
            <strong>纸带点距与加速度</strong>
            <small>3D 模型 · 实时数据 · 可录制</small>
          </div>
        </header>

        <section className="ticker-workspace" aria-label="打点计时器实验工作区">
          <div className="ticker-model-card">
            <div className="ticker-model-top">
              <div>
                <span className="ticker-live-dot" />
                交互模型<span className="ticker-model-caption">拖动旋转 · 滚轮缩放</span>
              </div>
              <button
                type="button"
                aria-pressed={exploded}
                onClick={() => setExploded((value) => !value)}
              >
                <Split size={15} />
                {exploded ? '合拢装置' : '拆解结构'}
              </button>
            </div>
            <div className="ticker-scene-wrap" ref={sceneHost}>
              <TickerTimerScene
                settings={settings}
                onElapsed={setElapsed}
                onFinished={() => setPlaying(false)}
                onUnavailable={() => setWebglUnavailable(true)}
              />
              {webglUnavailable && (
                <div className="ticker-webgl-fallback">
                  <img src="/learning-plaza/ticker-timer.svg" alt="打点计时器结构示意" />
                  <span>当前设备无法启动 WebGL。纸带数据计算仍可查看。</span>
                </div>
              )}
              <div className="ticker-scene-label">
                <ScanLine size={13} />
                {exploded ? '结构分解视图' : '等时间间隔打点 · 纸带逐渐加速'}
              </div>
              <div className="ticker-scene-badge">
                {frequency} Hz <span /> Δt = {((1 / frequency) * 1000).toFixed(0)} ms
              </div>
            </div>
            <div className="ticker-model-bottom">
              <p>
                <CircleHelp size={15} />
                每隔 5 个点取一个计数点，比较相邻等时间段内的位移。
              </p>
              <div className="ticker-actions">
                <button
                  type="button"
                  className="ticker-play"
                  disabled={playing}
                  onClick={() => {
                    if (elapsed >= 1.2) reset();
                    setPlaying(true);
                  }}
                >
                  <Play size={15} fill="currentColor" />
                  开始实验
                </button>
                <button
                  type="button"
                  disabled={!playing && !elapsed}
                  onClick={() => setPlaying(false)}
                >
                  <Pause size={15} />
                  暂停
                </button>
                <button type="button" onClick={reset}>
                  <RotateCcw size={15} />
                  重置
                </button>
                <button
                  type="button"
                  className={recording ? 'is-recording' : ''}
                  onClick={toggleRecording}
                >
                  <Video size={15} />
                  {recording ? '结束录制' : '录制演示'}
                </button>
              </div>
              <span className="ticker-record-status" role="status">
                {recordMessage}
              </span>
            </div>
          </div>

          <aside className="ticker-controls" aria-label="实验条件">
            <div className="ticker-section-heading">
              <div>
                <span>01</span>
                <h2>设置实验条件</h2>
              </div>
              <small>可随时调整</small>
            </div>
            <label className="ticker-control">
              <span>
                纸带加速度 <b>{acceleration.toFixed(1)} m/s²</b>
              </span>
              <input
                type="range"
                min="0.4"
                max="2.4"
                step="0.2"
                value={acceleration}
                disabled={playing}
                onChange={(event) => {
                  setAcceleration(Number(event.target.value));
                  reset();
                }}
              />
              <div>
                <small>缓慢变化</small>
                <small>快速变化</small>
              </div>
            </label>
            <label className="ticker-control">
              <span>
                交流电频率{' '}
                <b>
                  <select
                    value={frequency}
                    disabled={playing}
                    onChange={(event) => {
                      setFrequency(Number(event.target.value));
                      reset();
                    }}
                  >
                    <option value="50">50 Hz</option>
                    <option value="60">60 Hz</option>
                  </select>
                </b>
              </span>
              <small>每个点之间的时间由频率决定。</small>
            </label>
            <div className="ticker-hypothesis">
              <span>先想一想</span>
              <p>纸带上越靠后的点，间距会怎样变化？改变加速度后，点距的变化又会怎样？</p>
            </div>
            <div className="ticker-key">
              <span>每点间隔</span>
              <strong>{(1000 / frequency).toFixed(0)} ms</strong>
              <span>计数点间隔</span>
              <strong>{(5000 / frequency).toFixed(0)} ms</strong>
            </div>
            <div className="ticker-disassemble">
              <Expand size={15} />
              <span>拆解后可观察电磁铁、振片、振针、复写纸和纸带如何配合。</span>
            </div>
          </aside>
        </section>

        <section className="ticker-data" aria-label="实验数据">
          <header>
            <div>
              <span>02</span>
              <h2>读纸带数据</h2>
            </div>
            <p>采样时间间隔 {(interval * 1000).toFixed(0)} ms · 初速度按 0.25 m/s 建模</p>
          </header>
          {samples.length ? (
            <>
              <div className="ticker-data-grid">
                <div className="ticker-data-chart">
                  {samples.map((sample) => (
                    <div className="ticker-bar-row" key={sample.index}>
                      <span>
                        P{sample.index - 1} → P{sample.index}
                      </span>
                      <i>
                        <b
                          style={{
                            width: `${Math.max(5, (sample.distanceCm / maxDistance) * 100)}%`,
                          }}
                        />
                      </i>
                      <strong>{sample.distanceCm.toFixed(1)} cm</strong>
                    </div>
                  ))}
                </div>
                <div className="ticker-insight">
                  <span>观察线索</span>
                  <strong>
                    {samples.length > 2 ? '等时间间隔内的位移逐渐增大' : '纸带开始记录'}
                  </strong>
                  <p>
                    同一时间内位移增加，说明速度在增大。再比较各段位移的增量，可判断加速度是否近似恒定。
                  </p>
                </div>
              </div>
              <div className="ticker-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>计数段</th>
                      <th>时间 / s</th>
                      <th>位移 / cm</th>
                      <th>平均速度 / m·s⁻¹</th>
                    </tr>
                  </thead>
                  <tbody>
                    {samples.slice(-5).map((sample) => (
                      <tr key={sample.index}>
                        <td>
                          P{sample.index - 1} → P{sample.index}
                        </td>
                        <td>{interval.toFixed(2)}</td>
                        <td>{sample.distanceCm.toFixed(2)}</td>
                        <td>{sample.velocity.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="ticker-data-empty">
              <span>纸带还没有打点</span>
              <p>先调节加速度，再开始实验。模型会按打点频率生成等时间间隔的数据。</p>
              <button type="button" onClick={() => setPlaying(true)}>
                <Play size={14} fill="currentColor" />
                运行一次看看
              </button>
            </div>
          )}
        </section>
        <footer className="ticker-footer">
          <span>交互实验演示 · 位移按实验参数计算，3D 结构用于教学可视化</span>
          <span>拖动模型可旋转视角</span>
        </footer>
      </div>
    </main>
  );
}
