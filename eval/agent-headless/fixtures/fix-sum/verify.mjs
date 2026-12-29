import { add } from './math.mjs';

const actual = add(2, 3);
if (actual !== 5) {
  console.error(`add(2, 3) returned ${actual}, expected 5`);
  process.exit(1);
}
console.log('ok');
