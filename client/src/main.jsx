import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { PrefsProvider } from './prefs';
import './index.css';
import './responsive.css';
import { startTableLabels } from './utils/mobileTables';

startTableLabels();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PrefsProvider>
      <App />
    </PrefsProvider>
  </React.StrictMode>
);
