import './styles/main.css';
import { GameEngine } from './game/core/GameEngine';

let fatalShown = false;

function showFatalError(err: unknown): void {
  if (fatalShown) return;
  fatalShown = true;

  const uiRoot = document.getElementById('ui-root') ?? document.body;
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unexpected startup error';
  const stack = err instanceof Error && err.stack ? err.stack.split('\n').slice(0, 6).join('\n') : '';

  const overlay = document.createElement('div');
  overlay.id = 'fatal-error-overlay';
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(9,12,20,0.94);color:#f6f8ff;font-family:"Segoe UI",system-ui,sans-serif;pointer-events:auto;';

  const card = document.createElement('div');
  card.style.cssText =
    'max-width:540px;width:100%;background:#182136;border:3px solid #ff4558;border-radius:14px;padding:24px;box-shadow:0 12px 32px rgba(0,0,0,0.6);';

  const title = document.createElement('h2');
  title.textContent = 'Mega Bonk Failed to Start';
  title.style.cssText = 'margin:0 0 10px;font-size:22px;color:#ffd44d;text-transform:uppercase;';

  const desc = document.createElement('p');
  desc.textContent = message;
  desc.style.cssText = 'margin:0 0 12px;font-size:14px;line-height:1.5;color:#f6f8ff;';

  const tip = document.createElement('p');
  tip.textContent =
    'Tip: Make sure Hardware Acceleration / WebGL2 is enabled in your browser settings, or reload the page.';
  tip.style.cssText = 'margin:0 0 14px;font-size:12px;line-height:1.4;color:#9db0d4;';

  card.append(title, desc, tip);

  if (stack) {
    const pre = document.createElement('pre');
    pre.textContent = stack;
    pre.style.cssText =
      'margin:0 0 16px;padding:10px;border-radius:8px;background:#0b101d;color:#ff9ba6;font-size:11px;overflow:auto;white-space:pre-wrap;word-break:break-word;';
    card.appendChild(pre);
  }

  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.textContent = 'Reload Game';
  reloadBtn.style.cssText =
    'border:3px solid #06080f;border-radius:10px;padding:10px 18px;background:#ffbe2e;color:#0b0f18;font-weight:900;text-transform:uppercase;cursor:pointer;';
  reloadBtn.addEventListener('click', () => window.location.reload());
  card.appendChild(reloadBtn);

  overlay.appendChild(card);
  uiRoot.appendChild(overlay);
}

window.addEventListener('error', (event) => {
  const uiRoot = document.getElementById('ui-root');
  if (!uiRoot || uiRoot.childElementCount === 0) {
    showFatalError(event.error ?? event.message);
  }
});

window.addEventListener('unhandledrejection', (event) => {
  const uiRoot = document.getElementById('ui-root');
  if (!uiRoot || uiRoot.childElementCount === 0) {
    showFatalError(event.reason);
  }
});

let engine: GameEngine | null = null;

try {
  engine = new GameEngine();
  engine.start();
} catch (err) {
  console.error('[Mega Bonk] Fatal startup error:', err);
  showFatalError(err);
}

const handleResize = (): void => {
  engine?.resize();
};

const handleBeforeUnload = (): void => {
  window.removeEventListener('resize', handleResize);
  window.removeEventListener('beforeunload', handleBeforeUnload);
  engine?.destroy();
};

window.addEventListener('resize', handleResize);
window.addEventListener('beforeunload', handleBeforeUnload);
