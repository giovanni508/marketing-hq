import { runDemo } from './run-demo.ts';

const agentsDir = process.argv.find((a) => a.startsWith('--agents='))?.slice('--agents='.length);
await runDemo({ agentsDir });
