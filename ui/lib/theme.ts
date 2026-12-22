// Light or dark: the system's choice until you pick the other one, saved per browser.

import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const system = matchMedia('(prefers-color-scheme: dark)');
const systemTheme = (): Theme => (system.matches ? 'dark' : 'light');
const currentTheme = () => (localStorage.getItem('theme') as Theme | null) ?? systemTheme();

const listeners = new Set<() => void>();
function apply() {
	document.documentElement.classList.toggle('dark', currentTheme() === 'dark');
	for (const fn of listeners) fn();
}
system.addEventListener('change', apply);

/** Picking the system's own theme goes back to following it. */
export function setTheme(theme: Theme) {
	if (theme === systemTheme()) localStorage.removeItem('theme');
	else localStorage.setItem('theme', theme);
	apply();
}

export const useTheme = () =>
	useSyncExternalStore((fn) => {
		listeners.add(fn);
		return () => void listeners.delete(fn);
	}, currentTheme);
