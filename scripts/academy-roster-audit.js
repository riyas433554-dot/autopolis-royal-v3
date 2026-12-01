import { createClient } from '@supabase/supabase-js';
import {
  buildAcademyRosterAudit,
  listAcademyTracks,
} from '../api/academy-track-catalog.js';

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function selectByIds(client, table, columns, ids) {
  if (ids.length === 0) return [];
  const { data, error } = await client.from(table).select(columns).in('id', ids);
  if (error) throw new Error(`Read from ${table} failed: ${error.message}`);
  return data ?? [];
}

async function main() {
  const client = createClient(
    requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requiredEnv('SUPABASE_SERVICE_ROLE_KEY'),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const tracks = listAcademyTracks();
  const buildingSlugs = tracks.map(track => track.buildingSlug);
  const { data: profiles, error: profileError } = await client
    .from('agent_lifecycle_profiles')
    .select('agent_id,lifecycle_status,assigned_building_slug,company_id,role_template_id')
    .eq('lifecycle_status', 'academy')
    .in('assigned_building_slug', buildingSlugs);
  if (profileError) throw new Error(`Read from agent_lifecycle_profiles failed: ${profileError.message}`);

  const rows = profiles ?? [];
  const agentIds = [...new Set(rows.map(row => row.agent_id).filter(Number.isInteger))];
  const companyIds = [...new Set(rows.map(row => row.company_id).filter(Number.isInteger))];
  const roleTemplateIds = [...new Set(rows.map(row => row.role_template_id).filter(Number.isInteger))];

  const [agents, companies, roleTemplates, buildings] = await Promise.all([
    selectByIds(client, 'agents', 'id,building_slug,role,department', agentIds),
    selectByIds(client, 'companies', 'id,building_slug', companyIds),
    selectByIds(client, 'agent_role_templates', 'id,source_repo,department,role_name', roleTemplateIds),
    (async () => {
      const { data, error } = await client.from('buildings').select('slug').in('slug', buildingSlugs);
      if (error) throw new Error(`Read from buildings failed: ${error.message}`);
      return data ?? [];
    })(),
  ]);

  const agentById = new Map(agents.map(row => [row.id, row]));
  const companyById = new Map(companies.map(row => [row.id, row]));
  const roleTemplateById = new Map(roleTemplates.map(row => [row.id, row]));
  const existingBuildingSlugs = new Set(buildings.map(row => row.slug));

  const auditRows = rows.map(profile => {
    const agent = agentById.get(profile.agent_id);
    const company = companyById.get(profile.company_id);
    const roleTemplate = roleTemplateById.get(profile.role_template_id);
    return {
      agentId: profile.agent_id,
      lifecycleStatus: profile.lifecycle_status,
      assignedBuildingSlug: profile.assigned_building_slug,
      agentBuildingSlug: agent?.building_slug ?? null,
      companyId: profile.company_id,
      companyBuildingSlug: company?.building_slug ?? null,
      buildingExists: existingBuildingSlugs.has(profile.assigned_building_slug),
      roleTemplateExists: Boolean(roleTemplate),
      department: roleTemplate?.department ?? agent?.department ?? null,
      role: roleTemplate?.role_name ?? agent?.role ?? null,
      sourceRepo: roleTemplate?.source_repo ?? null,
    };
  });

  const report = buildAcademyRosterAudit(auditRows);
  console.log(JSON.stringify({
    generatedAt: new Date().toISOString(),
    mode: 'read_only',
    scope: { lifecycleStatus: 'academy', buildingSlugs },
    tracks,
    report,
  }, null, 2));
}

main().catch(error => {
  console.error(`Academy roster audit failed: ${error.message}`);
  process.exitCode = 1;
});
