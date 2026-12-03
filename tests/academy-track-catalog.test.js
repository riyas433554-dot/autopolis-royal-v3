import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTrackForAssignment,
  listAcademyTracks,
  buildAcademyRosterAudit,
} from '../api/academy-track-catalog.js';

const trackCases = [
  ['animation-anime', 'Original anime, manga, character and story IP', 'Production Specialist for Autopolis Anime Studio.', 'animation-anime.production'],
  ['animation-cartoon', 'Original cartoons, animation and family content', 'Quality & Test Engineer for Autopolis Cartoon Studio.', 'animation-cartoon.quality'],
  ['animation-movie', 'Original films, screenplay and movie production', 'Delivery & Operations Coordinator for Royal Film & Movie Studio.', 'animation-movie.operations'],
  ['media-studio', 'Video production, YouTube content and editing', 'Planning & Scheduling Specialist for Video & Content Studio 1.', 'media-studio.planning'],
  ['creator-hub', 'Creator content, reels and short-form videos', 'Production Specialist for Video & Content Studio 2.', 'creator-hub.production'],
  ['social-nexus', 'Creative ads, campaign assets and social content', 'Security & Compliance Reviewer for Social & Ads Agency.', 'social-nexus.compliance'],
  ['vfx-editing-co', 'VFX, CGI, compositing and post-production', 'Performance Optimizer for VFX & Editing Studio.', 'vfx-editing-co.performance'],
  ['design-studio', 'Design and Creative Services', 'Solution Architect for Autopolis Design Studio Company.', 'design-studio.architecture'],
  ['music-production', 'Music and Audio Production', 'Documentation & Knowledge Curator for Autopolis Music Production Company.', 'music-production.documentation'],
  ['archive-spire', 'Documentary Production, Records Preservation, Digitisation, Cataloguing', 'Research & Brief Analyst for Documentary & Archive Studio.', 'archive-spire.research'],
];

test('maps verified production buildings and canonical specialist roles to stable track IDs', () => {
  for (const [buildingSlug, department, role, trackId] of trackCases) {
    assert.deepEqual(
      getTrackForAssignment({ buildingSlug, department, role }),
      {
        status: 'mapped',
        trackId,
        buildingTrackId: buildingSlug,
        specialistRole: trackId.split('.').at(-1),
        matchedBy: 'building_department_role',
      },
    );
  }
});

test('lists the ten named production tracks without using numeric database IDs', () => {
  const tracks = listAcademyTracks();
  assert.equal(tracks.length, 10);
  assert.deepEqual(tracks.map(track => track.buildingSlug).sort(), trackCases.map(row => row[0]).sort());
  assert.ok(tracks.every(track => typeof track.id === 'string' && !/^\d+$/.test(track.id)));
});

test('routes ECC and generic unclassified role templates to review, never a guessed specialist track', () => {
  assert.equal(
    getTrackForAssignment({
      buildingSlug: 'animation-movie',
      department: 'ECC',
      role: 'Expert GDScript and Godot 4 code reviewer',
      sourceRepo: 'affaan-m/ECC',
    }).status,
    'needs_review',
  );
  assert.equal(
    getTrackForAssignment({
      buildingSlug: 'archive-spire',
      department: 'ECC',
      role: 'Documentation and codemap specialist',
      sourceRepo: 'affaan-m/ECC',
    }).reason,
    'ecc_role_requires_specialist_review',
  );
  assert.equal(
    getTrackForAssignment({
      buildingSlug: 'animation-anime',
      department: 'Original anime, manga, character and story IP',
      role: 'Unclassified specialist',
    }).reason,
    'unknown_specialist_role',
  );
});

test('rejects unknown buildings, missing fields and department conflicts for manual review', () => {
  assert.equal(
    getTrackForAssignment({ buildingSlug: 'unknown-studio', department: 'Anything', role: 'Production Specialist' }).reason,
    'unknown_building',
  );
  assert.equal(
    getTrackForAssignment({ buildingSlug: 'animation-anime', department: '', role: 'Production Specialist' }).reason,
    'missing_assignment_fields',
  );
  assert.equal(
    getTrackForAssignment({ buildingSlug: 'animation-anime', department: 'Cartoon production', role: 'Production Specialist' }).reason,
    'department_mismatch',
  );
});

test('roster audit catches company/building mismatch and agents not physically in Academy', () => {
  const input = [
    {
      agentId: 101,
      lifecycleStatus: 'academy',
      assignedBuildingSlug: 'animation-anime',
      agentBuildingSlug: 'agent-academy',
      companyId: 14,
      companyBuildingSlug: 'animation-anime',
      buildingExists: true,
      roleTemplateExists: true,
      department: 'Original anime, manga, character and story IP',
      role: 'Production Specialist for Autopolis Anime Studio.',
    },
    {
      agentId: 102,
      lifecycleStatus: 'academy',
      assignedBuildingSlug: 'animation-movie',
      agentBuildingSlug: 'animation-movie',
      companyId: 4,
      companyBuildingSlug: 'animation-cartoon',
      buildingExists: true,
      roleTemplateExists: true,
      department: 'Original films, screenplay and movie production',
      role: 'Delivery & Operations Coordinator for Royal Film & Movie Studio.',
    },
  ];

  const report = buildAcademyRosterAudit(input);
  assert.equal(report.totalCandidates, 2);
  assert.equal(report.mappedCount, 1);
  assert.equal(report.reviewCount, 1);
  assert.equal(report.candidates[0].trackId, 'animation-anime.production');
  assert.equal(report.candidates[1].reason, 'company_building_mismatch');
  assert.equal(report.candidates[1].status, 'needs_review');
});

test('roster audit never mutates the supplied source records', () => {
  const input = [{
    agentId: 103,
    lifecycleStatus: 'academy',
    assignedBuildingSlug: 'animation-anime',
    agentBuildingSlug: 'agent-academy',
    companyId: 14,
    companyBuildingSlug: 'animation-anime',
    buildingExists: true,
    roleTemplateExists: true,
    department: 'Original anime, manga, character and story IP',
    role: 'Production Specialist for Autopolis Anime Studio.',
  }];
  const before = structuredClone(input);
  buildAcademyRosterAudit(input);
  assert.deepEqual(input, before);
});

test('maps the automation specialist family and keeps ECC roster records in manual review', () => {
  assert.equal(
    getTrackForAssignment({
      buildingSlug: 'animation-anime',
      department: 'Original anime, manga, character and story IP',
      role: 'Automation Specialist for Autopolis Anime Studio.',
    }).trackId,
    'animation-anime.automation',
  );

  const report = buildAcademyRosterAudit([{
    agentId: 104,
    lifecycleStatus: 'academy',
    assignedBuildingSlug: 'archive-spire',
    agentBuildingSlug: 'agent-academy',
    companyId: 3,
    companyBuildingSlug: 'archive-spire',
    buildingExists: true,
    roleTemplateExists: true,
    department: 'ECC',
    role: 'Documentation and codemap specialist',
    sourceRepo: 'affaan-m/ECC',
  }]);
  assert.equal(report.reviewCount, 1);
  assert.equal(report.candidates[0].reason, 'ecc_role_requires_specialist_review');
});
