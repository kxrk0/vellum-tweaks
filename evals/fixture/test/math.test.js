const assert = require('node:assert');
const { add, subtract } = require('../src/math.js');

assert.strictEqual(add(2, 3), 5, 'add');
assert.strictEqual(subtract(9, 4), 5, 'subtract');
console.log('ok');
