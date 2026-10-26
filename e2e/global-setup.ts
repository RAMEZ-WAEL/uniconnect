export default function globalSetup() {
  if (!process.env.E2E_DATABASE_URL) {
    throw new Error(
      'E2E_DATABASE_URL is not set. Copy .env.example to .env (it points at uniconnect_e2e).',
    );
  }
}
