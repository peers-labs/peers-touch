import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MarketPane } from './MarketSurface';
import './market.css';

// Standalone dev harness (port 3410). The canonical surface is MarketPane,
// the same self-contained market mounted inside the North Star host.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MarketPane />
  </StrictMode>,
);
