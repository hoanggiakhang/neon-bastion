import './styles.css';
import { loadSave } from './save';
import { AppUI } from './ui/AppUI';

const appRoot = document.getElementById('app');
if (appRoot) {
  const save = loadSave();
  new AppUI(appRoot, save);
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
