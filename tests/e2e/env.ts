import path from 'node:path';

/** Repository root. */
export const ROOT = path.resolve(__dirname, '../..');
export const API_PORT = Number(process.env.E2E_API_PORT ?? 4100);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
export const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${WEB_PORT}`;
export const DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgres://rd:rd@localhost:5432/openkin_e2e';
