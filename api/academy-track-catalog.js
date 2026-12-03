const TRACKS = [
  { id: 'animation-anime', buildingSlug: 'animation-anime', name: 'Animation 1 — Anime', department: 'Original anime, manga, character and story IP' },
  { id: 'animation-cartoon', buildingSlug: 'animation-cartoon', name: 'Animation 2 — Cartoon', department: 'Original cartoons, animation and family content' },
  { id: 'animation-movie', buildingSlug: 'animation-movie', name: 'Animation 3 — Movies', department: 'Original films, screenplay and movie production' },
  { id: 'media-studio', buildingSlug: 'media-studio', name: 'Casual & Content — Video Content 1', department: 'Video production, YouTube content and editing' },
  { id: 'creator-hub', buildingSlug: 'creator-hub', name: 'Casual & Content — Video Content 2', department: 'Creator content, reels and short-form videos' },
  { id: 'social-nexus', buildingSlug: 'social-nexus', name: 'Publishing Center', department: 'Creative ads, campaign assets and social content' },
  { id: 'vfx-editing-co', buildingSlug: 'vfx-editing-co', name: 'VFX / CGI / Editing', department: 'VFX, CGI, compositing and post-production' },
  { id: 'design-studio', buildingSlug: 'design-studio', name: 'Design Studio', department: 'Design and Creative Services' },
  { id: 'music-production', buildingSlug: 'music-production', name: 'Music Production', department: 'Music and Audio Production' },
  { id: 'archive-spire', buildingSlug: 'archive-spire', name: 'Documentary & Archive', department: 'Documentary Production, Records Preservation, Digitisation, Cataloguing' },
];

const ROLE_FAMILIES = [
  ['Automation Specialist', 'automation'],
  ['Delivery & Operations Coordinator', 'operations'],
  ['Documentation & Knowledge Curator', 'documentation'],
  ['Performance Optimizer', 'performance'],
  ['Planning & Scheduling Specialist', 'planning'],
  ['Production Specialist', 'production'],
  ['Quality & Test Engineer', 'quality'],
  ['Research & Brief Analyst', 'research'],
  ['Security & Compliance Reviewer', 'compliance'],
  ['Solution Architect', 'architecture'],
];

const TRACK_BY_BUILDING = new Map(TRACKS.map(track => [track.buildingSlug, track]));

function needsReview(reason) {
  return { status: 'needs_review', reason };
}

export function listAcademyTracks() {
  return TRACKS.map(track => ({ ...track }));
}

export function getTrackForAssignment({ buildingSlug, department, role, sourceRepo } = {}) {
  if (!buildingSlug || !department || !role) return needsReview('missing_assignment_fields');

  const track = TRACK_BY_BUILDING.get(buildingSlug);
  if (!track) return needsReview('unknown_building');

  if (sourceRepo === 'affaan-m/ECC' || department === 'ECC') {
    return needsReview('ecc_role_requires_specialist_review');
  }

  if (department !== track.department) return needsReview('department_mismatch');

  const roleFamily = ROLE_FAMILIES.find(([prefix]) => role.startsWith(prefix));
  if (!roleFamily) return needsReview('unknown_specialist_role');

  const specialistRole = roleFamily[1];
  return {
    status: 'mapped',
    trackId: `${track.id}.${specialistRole}`,
    buildingTrackId: track.id,
    specialistRole,
    matchedBy: 'building_department_role',
  };
}

export function buildAcademyRosterAudit(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Academy roster rows must be an array');

  const candidates = rows.map(row => {
    let mapping;
    if (row.lifecycleStatus !== 'academy') mapping = needsReview('not_academy_candidate');
    else if (!row.buildingExists) mapping = needsReview('building_not_found');
    else if (!row.roleTemplateExists) mapping = needsReview('missing_role_template');
    else if (row.companyId == null || !row.companyBuildingSlug) mapping = needsReview('missing_company_mapping');
    else if (row.companyBuildingSlug !== row.assignedBuildingSlug) mapping = needsReview('company_building_mismatch');
    else if (row.agentBuildingSlug !== 'agent-academy') mapping = needsReview('agent_not_in_academy');
    else mapping = getTrackForAssignment({
      buildingSlug: row.assignedBuildingSlug,
      department: row.department,
      role: row.role,
      sourceRepo: row.sourceRepo,
    });

    return {
      agentId: row.agentId,
      buildingSlug: row.assignedBuildingSlug ?? null,
      companyId: row.companyId ?? null,
      status: mapping.status,
      ...(mapping.trackId ? { trackId: mapping.trackId } : {}),
      ...(mapping.reason ? { reason: mapping.reason } : {}),
    };
  });

  const byBuilding = {};
  for (const candidate of candidates) {
    const key = candidate.buildingSlug ?? '(missing)';
    const entry = byBuilding[key] ??= { total: 0, mapped: 0, needsReview: 0 };
    entry.total += 1;
    if (candidate.status === 'mapped') entry.mapped += 1;
    else entry.needsReview += 1;
  }

  const mappedCount = candidates.filter(candidate => candidate.status === 'mapped').length;
  return {
    totalCandidates: candidates.length,
    mappedCount,
    reviewCount: candidates.length - mappedCount,
    byBuilding,
    candidates,
  };
}
