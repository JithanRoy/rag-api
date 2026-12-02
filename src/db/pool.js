// Shared pg Pool (create it from process.env.DATABASE_URL)
import pg from 'pg';


const { Pool } = pg;

export const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
})


pool.on('error', (err) => {
    console.error('Unexpected error on idle client', err);
});
