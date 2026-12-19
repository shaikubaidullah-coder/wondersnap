import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');

await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });

await cp(join(ROOT, 'index.html'), join(DIST, 'index.html'));
await cp(join(ROOT, 'styles.css'), join(DIST, 'styles.css'));
await cp(join(ROOT, 'src'), join(DIST, 'src'), { recursive: true });
await cp(join(ROOT, 'models'), join(DIST, 'models'), { recursive: true });

const mpDest = join(DIST, 'node_modules', '@mediapipe', 'tasks-vision');
await mkdir(mpDest, { recursive: true });
await cp(join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision', 'vision_bundle.mjs'), join(mpDest, 'vision_bundle.mjs'));
await cp(join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'), join(mpDest, 'wasm'), { recursive: true });

console.log('Built static WonderSnap bundle into dist/');
