// Runs before the first paint, so a dark page never flashes white. The rest is in lib/theme.ts.
{
	const saved = localStorage.getItem('theme');
	const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
	document.documentElement.classList.toggle('dark', dark);
}
