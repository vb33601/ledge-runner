// A static build of the game for the APK. Next's `output: 'export'` refuses any dynamic route,
// and the API is the only one — so the routes are moved out of `app/` for the build and put
// back afterwards, whether the build succeeds or fails.
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const api = 'app/api';
const stash = '.static-export-api';
if (existsSync(stash)) rmSync(stash, { recursive: true });
mkdirSync(stash, { recursive: true });
cpSync(api, `${stash}/api`, { recursive: true });
rmSync(api, { recursive: true });
const restore = () => { rmSync(api, { recursive: true, force: true }); cpSync(`${stash}/api`, api, { recursive: true }); rmSync(stash, { recursive: true, force: true }); };
// A failed build leaves a partial `.next` behind, which the next one reads as stale output.
rmSync('.next', { recursive: true, force: true });
const r = spawnSync('npx', ['next', 'build'], { stdio: 'inherit', env: { ...process.env, STATIC_EXPORT: '1' } });
restore();
process.exit(r.status ?? 1);
