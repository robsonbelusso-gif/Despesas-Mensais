import { createBridge } from './bridge.mjs';

// Read only this function's configuration. No service_role/key recovery or production value in source.
const fields = [
  'INTAKE_ADMIN_BRIDGE_ENABLED',
  'INTAKE_ORIGIN',
  'INTAKE_OWNER_PROXY_KEY',
  'FINANCE_OWNER_ID',
  'FINANCE_OWNER_VERIFIED_EMAIL',
  'SUPABASE_ANON_KEY',
  'INTAKE_APPROVAL_READY_APPS',
] as const;
const cfg = Object.fromEntries(fields.map((key) => [key, Deno.env.get(key)]));
Deno.serve(createBridge(cfg));
