import React from 'react';
import ReactDOM from 'react-dom/client';
import { detectLocale, t } from '../shared/i18n';
import { App } from './App';
import './styles.css';

const locale = detectLocale();
document.documentElement.lang = locale;
const isSidePanel = document.body.dataset.view === 'sidepanel';
document.title = t(isSidePanel ? 'pageTitleSidePanel' : 'pageTitleDashboard', undefined, locale);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
