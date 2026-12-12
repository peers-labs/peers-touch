import React from 'react';
import { createRoot } from 'react-dom/client';
import { installGlobalScrollbarActivity } from '@peers-touch/ui';
import { PrototypePortal } from './App';

// Plain prototype scroll regions (non-ScrollArea) reveal their quiet thumb on
// real scroll activity; the owned ScrollArea keeps its own higher-fidelity
// contract. Geometry is never touched, so gutter width stays stable.
installGlobalScrollbarActivity();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PrototypePortal />
  </React.StrictMode>,
);
