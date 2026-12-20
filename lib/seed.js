import { openDb } from './db.js';
import { addDemoVisits } from './demo.js';
const { db } = openDb({ force: process.argv.includes('--force') });
console.log('demo visits:', addDemoVisits(db));
