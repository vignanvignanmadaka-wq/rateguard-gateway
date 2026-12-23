import path from 'node:path';
import { createRateGuardServer } from './app.js';

const PORT = Number(process.env.PORT || 4000);
const RATE_LIMIT_CAPACITY = Number(process.env.RATE_LIMIT_CAPACITY || 20);
const RATE_LIMIT_REFILL_PER_SEC = Number(process.env.RATE_LIMIT_REFILL_PER_SEC || 2);
const DATA_FILE = process.env.DATA_FILE || path.resolve('data', 'urls.json');

const { server } = createRateGuardServer({
  capacity: RATE_LIMIT_CAPACITY,
  refillPerSec: RATE_LIMIT_REFILL_PER_SEC,
  dataFile: DATA_FILE,
});

server.listen(PORT, () => {
  console.log(`RateGuard Gateway running on http://localhost:${PORT}`);
});
