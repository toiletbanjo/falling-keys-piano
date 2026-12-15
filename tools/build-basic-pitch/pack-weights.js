// Copies the Basic Pitch model and stores its weights as base64 JSON,
// because the claude.ai page host doesn't serve .bin files.
const fs = require('fs');
const src = 'node_modules/@spotify/basic-pitch/model/';
fs.copyFileSync(src + 'model.json', '../../web/model/model.json');
const b64 = fs.readFileSync(src + 'group1-shard1of1.bin').toString('base64');
fs.writeFileSync('../../web/model/weights.json', JSON.stringify({ b64 }));
