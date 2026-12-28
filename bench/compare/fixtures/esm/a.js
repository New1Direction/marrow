import { count, inc } from '/esm/b.js';
export function run() {
  inc();
  return 'esm:' + count;
}
