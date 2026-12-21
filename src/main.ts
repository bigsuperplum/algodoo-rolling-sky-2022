import './styles.css';
import { ClassicAlgodooEngine } from './core/classicEngine.ts';
import type { CameraMode, EngineSnapshot } from './core/types.ts';

const canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
const pillStage = document.getElementById('pill-stage')!;
const pillAlive = document.getElementById('pill-alive')!;
const pillState = document.getElementById('pill-state')!;
const ballList = document.getElementById('ball-list')!;
const startBanner = document.getElementById('start-banner')!;
const winnerBanner = document.getElementById('winner-banner')!;
const winnerImg = document.getElementById('winner-img') as HTMLImageElement;
const winnerName = document.getElementById('winner-name')!;
const winnerSub = document.getElementById('winner-sub')!;
const btnPlay = document.getElementById('btn-play')!;
const btnReset = document.getElementById('btn-reset')!;
const btnStartOverlay = document.getElementById('btn-start-overlay')!;
const btnRestartWinner = document.getElementById('btn-restart-winner')!;
const rankPanel = document.getElementById('rank-panel')!;
const rankBackdrop = document.getElementById('rank-backdrop')!;
const btnRankToggle = document.getElementById('btn-rank-toggle') as HTMLButtonElement;
const btnRankClose = document.getElementById('btn-rank-close') as HTMLButtonElement;
const speedSlider = document.getElementById('speed-slider') as HTMLInputElement;
const speedVal = document.getElementById('speed-val') as HTMLButtonElement;
const camBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.cam-btn'));

function renderSnapshot(snap: EngineSnapshot): void {
  const stageNum = Math.min(snap.currentStageIdx + 1, 12);
  pillStage.textContent =
    snap.currentStageIdx >= 12 ? '恭喜通关！' : `第 ${stageNum} / 12 关 · ${snap.currentStageName}`;
  pillAlive.textContent = `存活 ${snap.aliveCount} / ${snap.totalCount}`;
  pillState.textContent = !snap.running
    ? '按空格开始'
    : snap.winner
      ? `已完赛 · ${snap.elapsed.toFixed(1)}s`
      : snap.paused
        ? `已暂停 · ${snap.elapsed.toFixed(1)}s`
        : `进行中 · ${snap.elapsed.toFixed(1)}s`;

  btnPlay.textContent = !snap.running ? '▶ 开始' : snap.paused ? '▶ 继续' : '⏸ 暂停';
  startBanner.classList.toggle('hidden', snap.running);

  if (snap.winner) {
    winnerBanner.classList.remove('hidden');
    winnerImg.src = snap.winner.texUrl;
    winnerName.textContent = snap.winner.name;
    winnerSub.textContent = `用时 ${snap.elapsed.toFixed(1)} 秒，原版 12 关淘汰赛冠军`;
  } else {
    winnerBanner.classList.add('hidden');
  }

  const spdStr = snap.speed.toFixed(1);
  if (document.activeElement !== speedSlider) {
    speedSlider.value = spdStr;
  }
  const pct = ((snap.speed - 0.2) / (10 - 0.2)) * 100;
  speedSlider.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
  speedVal.textContent = `${spdStr}×`;
  speedVal.classList.toggle('boost', snap.speed > 1.05);
  for (const b of camBtns) {
    b.classList.toggle('active', b.dataset.cam === snap.cameraMode);
  }

  ballList.innerHTML = snap.balls
    .map((b, i) => {
      const cls = ['ball-row', !b.alive ? 'out' : '', i === 0 && b.alive ? 'leader' : '']
        .filter(Boolean)
        .join(' ');
      const stLabel = b.alive
        ? b.stageIndex >= 12 || b.finalRank === 1
          ? '👑 第1名'
          : `${b.stageIndex + 1}`
        : `第${b.finalRank ?? snap.totalCount - b.stageIndex}名`;
      return `<li class="${cls}"><img src="${b.texUrl}" alt="${b.name}" /><span class="ball-name">${b.name}</span><span class="ball-stg">${stLabel}</span></li>`;
    })
    .join('');
}

const engine = new ClassicAlgodooEngine(canvas, renderSnapshot);

function setRankDrawerOpen(open: boolean): void {
  rankPanel.classList.toggle('open', open);
  rankBackdrop.classList.toggle('open', open);
  btnRankToggle.setAttribute('aria-expanded', String(open));
}

btnRankToggle.addEventListener('click', () => setRankDrawerOpen(!rankPanel.classList.contains('open')));
btnRankClose.addEventListener('click', () => setRankDrawerOpen(false));
rankBackdrop.addEventListener('click', () => setRankDrawerOpen(false));

const onViewportResize = () => {
  if (window.innerWidth >= 1024) setRankDrawerOpen(false);
  engine.handleResize();
};
window.addEventListener('resize', onViewportResize);
window.addEventListener('orientationchange', () => setTimeout(onViewportResize, 80));
window.visualViewport?.addEventListener('resize', onViewportResize);
btnPlay.addEventListener('click', () => engine.togglePlayPause());
btnStartOverlay.addEventListener('click', () => engine.start());
btnReset.addEventListener('click', () => engine.reset());
btnRestartWinner.addEventListener('click', () => {
  engine.reset();
  engine.start();
});

speedSlider.addEventListener('input', () => {
  const s = Number(speedSlider.value) || 1;
  const pct = ((s - 0.2) / (10 - 0.2)) * 100;
  speedSlider.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
  speedVal.textContent = `${s.toFixed(1)}×`;
  engine.setSpeed(s);
});
speedVal.addEventListener('click', () => {
  speedSlider.value = '1.0';
  engine.setSpeed(1);
});
for (const b of camBtns) {
  b.addEventListener('click', () => engine.setCameraMode((b.dataset.cam as CameraMode) || 'follow'));
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    engine.togglePlayPause();
  } else if (e.code === 'KeyR') {
    engine.reset();
  } else if (e.code === 'Digit1') {
    engine.setCameraMode('follow');
  } else if (e.code === 'Digit2') {
    engine.setCameraMode('overview');
  }
});

// Expose handle for debugging / quick inspection
(window as unknown as Record<string, unknown>).__classicEngine = engine;

engine.load('./data/classic_scene.json').catch((err) => {
  pillState.textContent = '加载失败';
  console.error(err);
});
