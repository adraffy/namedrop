import './lib/nonce.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { takeToken } from './lib/namecheap.ts';
import { start } from './lib/store.ts';

takeToken();
start();

createRoot(document.getElementById('app') as HTMLElement).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
