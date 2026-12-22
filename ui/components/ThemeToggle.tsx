import { Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { setTheme, useTheme } from '../lib/theme.ts';

export function ThemeToggle() {
	const next = useTheme() === 'dark' ? 'light' : 'dark';
	const label = `Switch to ${next} mode`;
	return (
		<Button variant="ghost" size="icon-sm" title={label} aria-label={label} onClick={() => setTheme(next)}>
			{next === 'light' ? <Sun /> : <Moon />}
		</Button>
	);
}
