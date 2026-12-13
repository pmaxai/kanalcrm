import { UserManager } from 'oidc-client-ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createAuthSettings } from './auth/settings';
import { Root } from './Root';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Element #root fehlt in index.html.');

const userManager = new UserManager(createAuthSettings(window.location.origin));

createRoot(container).render(
  <StrictMode>
    <Root userManager={userManager} />
  </StrictMode>,
);
