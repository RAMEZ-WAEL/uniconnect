/**
 * Developer CLI for the running simulators.
 *   npm run sim:advance -- [sis|hr|all]          apply the next data revision
 *   npm run sim:fault -- <sis|hr> <none|flaky|down|slow> [failures]
 */
const [command, target = 'all', mode, count] = process.argv.slice(2);
const token = process.env.SIMULATOR_CONTROL_TOKEN;
if (!token) {
  console.error('SIMULATOR_CONTROL_TOKEN is not set. Copy .env.example to .env first.');
  process.exit(1);
}
const urls: Record<string, string> = {
  sis: process.env.SIS_BASE_URL ?? 'http://127.0.0.1:4101',
  hr: process.env.HR_BASE_URL ?? 'http://127.0.0.1:4102',
};

async function control(system: string, body: unknown) {
  const response = await fetch(`${urls[system]}/__control/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-control-token': token! },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${system}: HTTP ${response.status}`);
  const state = (await response.json()) as { revision: number; fault: { mode: string } };
  console.warn(`[${system}] revision=${state.revision} fault=${state.fault.mode}`);
}

const systems = target === 'all' ? ['sis', 'hr'] : [target];
if (!systems.every((s) => s in urls)) {
  console.error(`Unknown system "${target}". Use sis, hr or all.`);
  process.exit(1);
}
try {
  if (command === 'advance') {
    for (const s of systems) await control(s, { advance: true });
  } else if (command === 'fault' && mode) {
    for (const s of systems)
      await control(s, { fault: { mode, failures: count ? Number(count) : undefined } });
  } else {
    console.error(
      'Usage: advance [sis|hr|all] | fault <sis|hr|all> <none|flaky|down|slow> [failures]',
    );
    process.exit(1);
  }
} catch (error) {
  console.error(`Control request failed: ${(error as Error).message}. Are the simulators running?`);
  process.exit(1);
}
