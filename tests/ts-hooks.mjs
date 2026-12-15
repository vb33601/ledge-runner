// Lets node:test import the app's TypeScript modules directly.
// - extensionless relative imports ('./levels') resolve to the .ts file, as Next's bundler does
// - the '@/...' alias (project root) resolves the same way
// - package.json has no "type", so .ts files with ESM syntax need their format declared
import { registerHooks } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const asUrl = (p) => (p.startsWith('file:') ? new URL(p) : new URL(p, 'file://'));

registerHooks({
  resolve(specifier, context, nextResolve) {
    const aliased = specifier.startsWith('@/') ? new URL('../' + specifier.slice(2), import.meta.url).href : null;
    if (aliased && !/\.[cm]?[jt]sx?$/.test(aliased)) {
      const candidate = new URL(aliased + '.ts');
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    if (specifier.startsWith('.') && context.parentURL && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const candidate = new URL(specifier + '.ts', context.parentURL);
      if (existsSync(fileURLToPath(candidate)) && statSync(fileURLToPath(candidate)).isFile()) {
        return nextResolve(specifier + '.ts', context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const u = asUrl(url);
    if (u.pathname.endsWith('.ts')) {
      const result = nextLoad(url, context);
      return { ...result, format: 'module-typescript' };
    }
    return nextLoad(url, context);
  },
});
