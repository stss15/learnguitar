import '@fontsource-variable/geologica';
import '@fontsource-variable/atkinson-hyperlegible-next';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from './app/router';
import { App } from './app/App';
import { AppProvider } from './app/AppProvider';
import './styles/global.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </HashRouter>
  </React.StrictMode>,
);
