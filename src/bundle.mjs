// The page's JavaScript and CSS, built from ui/ when namedrop starts.

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, optimize } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UI = join(ROOT, 'ui');

async function buildJs() {
	const built = await Bun.build({
		entrypoints: [join(UI, 'main.tsx')],
		target: 'browser',
		minify: true,
		// Named, because bun ignores a tsconfig inside node_modules, which is where a global install lives.
		tsconfig: join(ROOT, 'tsconfig.json'),
		define: { 'process.env.NODE_ENV': '"production"' },
	});
	return built.outputs.find((o) => o.kind === 'entry-point').text();
}

// Not bun-plugin-tailwind: it also skips node_modules, so a global install would get no utility classes.
async function buildCss() {
	const compiler = await compile(await Bun.file(join(UI, 'styles.css')).text(), { base: UI, onDependency() {} });
	const sources = [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: UI })];
	const files = await Promise.all(
		sources.map(async (name) => ({ content: await Bun.file(join(UI, name)).text(), extension: name.split('.').pop() })),
	);
	return optimize(compiler.build(new Scanner({}).scanFiles(files)), { minify: true }).code;
}

let bundle;
/** Resolves to { js, css }. Built once; a failed build is tried again on the next call. */
export function uiBundle() {
	if (!bundle) {
		bundle = Promise.all([buildJs(), buildCss()]).then(([js, css]) => ({ js, css }));
		bundle.catch(() => {
			bundle = undefined;
		});
	}
	return bundle;
}
