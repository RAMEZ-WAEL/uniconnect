import { createHrServer } from './hr-server.js';
import { createSisServer } from './sis-server.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name}. Copy .env.example to .env first.`);
    process.exit(1);
  }
  return value;
}

const system = process.argv[2];
const host = process.env.SIMULATOR_HOST ?? '127.0.0.1';
const controlToken = required('SIMULATOR_CONTROL_TOKEN');

if (system === 'sis') {
  const { app } = createSisServer({ apiKey: required('SIS_API_KEY'), controlToken });
  const port = Number(process.env.SIS_PORT ?? 4101);
  await app.listen({ host, port });
  console.warn(`[sis] Student Information System simulator listening on http://${host}:${port}`);
} else if (system === 'hr') {
  const { app } = createHrServer({ apiKey: required('HR_API_KEY'), controlToken });
  const port = Number(process.env.HR_PORT ?? 4102);
  await app.listen({ host, port });
  console.warn(`[hr] HR / Staff Directory simulator listening on http://${host}:${port}`);
} else {
  console.error('Usage: tsx src/main.ts <sis|hr>');
  process.exit(1);
}
