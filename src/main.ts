import './ui/tokens.css';
import './ui/layout.css';
import { startApp } from './ui/appShell';

// Klawiatura iOS: wysokość widocznego obszaru i przesunięcie jako zmienne CSS.
const vv = window.visualViewport;
if (vv) {
  let pending = false;
  const sync = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      const style = document.documentElement.style;
      style.setProperty('--vvh', `${vv.height}px`);
      style.setProperty('--kb-offset', `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    });
  };
  vv.addEventListener('resize', sync);
  vv.addEventListener('scroll', sync);
  sync();
}

startApp(document.getElementById('app')!);
