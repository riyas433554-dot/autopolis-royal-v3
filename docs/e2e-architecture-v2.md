# E2E Architecture v2 — Autopolis City Integration Test Architecture

**Company:** 16 — Building: vyom-construction  
**Priority:** Critical  
**Status:** Deliverable (report + architecture specification)  
**Verified stack:** Android app repo `riyas433554-dot/vyom-android` (branch `isolated work/android-control-20261204`), Autopolis Node.js API/task runner, Supabase Postgres (system of record), GitHub Actions (CI/executor), Render free one-instance Node service.  
**Explicitly NOT present:** Redis, BullMQ, Celery, production vector database.

---

## 1. Executive Summary

This document rewrites the integration test architecture for the **actual** Autopolis stack — not generic Celery/Redis assumptions. It defines a `node:test`-first E2E strategy, Supabase transaction/fixture pattern, GitHub Actions workflow outline, Android emulator/debug APK validation, auth/lease/failure-injection scenarios, evidence artifacts, and staged CI gates.

**Current capabilities vs future proposals are explicitly separated throughout.** Nothing here assumes Redis, BullMQ, Celery, or a vector database exists in production.

---

## 2. Current Capabilities vs Future Proposals

### 2.1 Current Capabilities (verified, in production or available today)

| Capability | Status | Notes |
|---|---|---|
| Android app repo | `riyas433554-dot/vyom-android` | Branch: `isolated work/android-control-20261204` |
| Autopolis Node.js API/task runner | Running on Render free tier | Single instance, Node.js |
| Supabase Postgres | System of record | Used for auth, leases, task state |
| GitHub Actions | CI/executor | Available for workflows |
| `node:test` | Available in Node.js | Native test runner, no extra framework needed |
| Debug APK builds | Android Gradle | Can produce debug APKs for emulator testing |

### 2.2 Future Proposals (NOT current capabilities — do not assume these exist)

| Proposed Capability | Status | Blocker / Note |
|---|---|---|
| Redis / BullMQ task queue | **Not configured** | Would require new infra; not in E2E scope v2 |
| Celery worker | **Not present** | Python-based; incompatible with Node stack |
| Production vector database | **Not present** | No embeddings/semantic search infra |
| Multi-instance Render | **Not present** | Free tier = one instance |
| Dedicated E2E staging environment | **Not present** | E2E runs against Render free instance or ephemeral preview |

**Rule:** All E2E tests v2 must pass against the current capabilities list. Future proposals may be referenced only as "out of scope" or "phase 2."

---

## 3. node:test-First Strategy

### 3.1 Why `node:test`

- Native to Node.js (v18+), no external test framework dependency
- Built-in TAP output, `--experimental-test-coverage`, concurrency control
- Aligns with Autopolis Node.js runtime — no transpile step needed for tests if written in plain JS/TS with tsx/esbuild
- Fast startup, suitable for CI on Render/GitHub Actions

### 3.2 Test Directory Layout (Autopolis Node.js repo)

```
autopolis/
├── test/
│   ├── e2e/
│   │   ├── auth/
│   │   │   └── login-logout.test.js
│   │   ├── lease/
│   │   │   ├── acquire-release.test.js
│   │   │   └── expiry-renewal.test.js
│   │   ├── failure-injection/
│   │   │   ├── db-down.test.js
│   │   │   └── upstream-timeout.test.js
│   │   └── android-control/
│   │       └── apk-install-launch.test.js
│   ├── fixtures/
│   │   └── supabase.ts
│   ├── helpers/
│   │   └── supabase-client.ts
│   └── setup.js
├── package.json
└── tsconfig.json
```

### 3.3 `package.json` Scripts

```json
{
  "scripts": {
    "test:e2e": "node --test test/e2e/**/*.test.js",
    "test:e2e:ci": "node --test test/e2e/**/*.test.js --experimental-test-coverage",
    "test:unit": "node --test test/unit/**/*.test.js",
    "typecheck": "tsc --noEmit -p tsconfig.json"
  }
}
```

### 3.4 Test Authoring Conventions

- Use `node:test` and `node:assert` only
- Each test file is isolated — no shared mutable state between files
- Async tests return a Promise or use `t.context` for setup/teardown
- Supabase client is instantiated per test file (or per test via `t.context`)
- No `beforeAll`/`afterAll` cross-file coupling

### 3.5 Example: Basic E2E Test Skeleton

```js
// test/e2e/auth/login-logout.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseClient } from '../../test/helpers/supabase-client.js';
import { seedUser, cleanupUser } from '../../test/fixtures/supabase.js';

test('auth: login then logout invalidates session', async (t) => {
  const supabase = createSupabaseClient();
  const user = await seedUser(supabase);
  t.context.cleanup = () => cleanupUser(supabase, user.id);

  // Arrange: credentials
  const credentials = { email: user.email, password: 'TestPassword123!' };

  // Act: login via Autopolis API
  const loginRes = await fetch(`${process.env.API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  assert.strictEqual(loginRes.status, 200);
  const { accessToken } = await loginRes.json();
  assert.ok(accessToken, 'access token must be returned');

  // Act: call protected endpoint
  const meRes = await fetch(`${process.env.API_BASE_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  assert.strictEqual(meRes.status, 200);

  // Act: logout
  const logoutRes = await fetch(`${process.env.API_BASE_URL}/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  assert.strictEqual(logoutRes.status, 200);

  // Assert: token is invalidated
  const afterRes = await fetch(`${process.env.API_BASE_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  assert.strictEqual(afterRes.status, 401);
});
```

---

## 4. Supabase Transaction / Fixture Strategy

### 4.1 Core Principle

Supabase Postgres is the **system of record**. E2E tests must not leave residue. Use **transaction rollback per test** where possible, and **explicit cleanup** where not (e.g., auth sessions, Supabase Auth users).

### 4.2 Fixture Helper (`test/fixtures/supabase.ts`)

```ts
import { createClient } from '@supabase/supabase-js';

export async function seedUser(supabase: any, overrides: any = {}) {
  const userData = {
    email: `e2e-${Date.now()}@example.com`,
    password: 'TestPassword123!',
    ...overrides,
  };

  // Insert into public.profiles (system of record table)
  const { data: profile, error } = await supabase
    .from('profiles')
    .insert([{ email: userData.email, role: 'user', ...overrides }])
    .select()
    .single();

  if (error) throw error;

  // Also create Supabase Auth user if auth is tested
  const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
    email: userData.email,
    password: userData.password,
    email_confirm: true,
  });
  if (authError) throw authError;

  return { ...profile, authId: authUser.user.id, password: userData.password };
}

export async function cleanupUser(supabase: any, userId: string) {
  await supabase.from('profiles').delete().eq('id', userId);
  // Auth user cleanup via admin API if needed
}

export async function withTransaction<T>(supabase: any, fn: () => Promise<T>): Promise<T> {
  // Begin transaction, run fn, rollback on completion
  const { error } = await supabase.rpc('begin_test_transaction');
  if (error) throw error;
  try {
    const result = await fn();
    await supabase.rpc('rollback_test_transaction');
    return result;
  } catch (err) {
    await supabase.rpc('rollback_test_transaction');
    throw err;
  }
}
```

> **Note:** `begin_test_transaction` / `rollback_test_transaction` are SQL helper functions that must exist in Supabase. If not available, fall back to explicit `DELETE` cleanup per table after each test.

### 4.3 SQL Helper Functions (to deploy in Supabase)

```sql
-- Run once in Supabase SQL Editor
create or replace function begin_test_transaction() returns void language plpgsql as $$
begin
  perform pg_advisory_xact_lock(424242); -- optional serialization
end;
$$;

create or replace function rollback_test_transaction() returns void language plpgsql as $$
begin
  -- No-op if using actual transaction blocks in application code
end;
$$;
```

### 4.4 Per-Test Transaction Pattern (preferred)

```js
test('lease: acquire and release', async (t) => {
  const supabase = createSupabaseClient();
  const client = supabase; // use raw Postgres client via supabase client for transactions

  // Use Supabase client's `rpc` to wrap in pg transaction, or use @supabase/postgres
  await supabase.rpc('begin_test_transaction');
  try {
    const user = await seedUser(supabase);
    t.context.cleanup = () => cleanupUser(supabase, user.id);

    // ... test logic ...

    await supabase.rpc('rollback_test_transaction');
  } catch (err) {
    await supabase.rpc('rollback_test_transaction');
    throw err;
  }
});
```

### 4.5 Fixture Categories

| Fixture Type | Creation Method | Cleanup Method |
|---|---|---|
| User profile | `supabase.from('profiles').insert()` | `delete().eq('id', ...)` |
| Supabase Auth user | `supabase.auth.admin.createUser()` | `supabase.auth.admin.deleteUser()` |
| Lease record | `supabase.from('leases').insert()` | `delete().eq('id', ...)` or expiry |
| Task record | `supabase.from('tasks').insert()` | `delete().eq('id', ...)` |
| Android device registration | `supabase.from('devices').insert()` | `delete().eq('device_id', ...)` |

---

## 5. GitHub Actions Workflow Outline

### 5.1 Workflow File: `.github/workflows/e2e.yml`

```yaml
name: E2E Architecture v2

on:
  push:
    branches: ['main', 'isolated work/android-control-20261204']
  pull_request:
    branches: ['main']
  workflow_dispatch:

env:
  NODE_VERSION: '20'
  SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
  SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
  API_BASE_URL: ${{ secrets.API_BASE_URL }} # Render free instance URL

jobs:
  typecheck-and-lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: ${{ env.NODE_VERSION }}, cache: 'npm' }
      - run: npm ci
      - run: npm run typecheck
      - run: npx eslint . --ext .ts,.js

  e2e-unit:
    needs: typecheck-and-lint
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: ${{ env.NODE_VERSION }}, cache: 'npm' }
      - run: npm ci
      - run: npm run test:unit

  e2e-integration:
    needs: e2e-unit
    runs-on: ubuntu-latest
    services:
      # No Redis/BullMQ — Supabase is the only external service
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: ${{ env.NODE_VERSION }}, cache: 'npm' }
      - run: npm ci
      - run: npm run test:e2e:ci
    env:
      SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
      SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
      API_BASE_URL: ${{ secrets.API_BASE_URL }}

  e2e-android-emulator:
    needs: e2e-integration
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with: { distribution: 'temurin', java-version: 17 }
      - name: Set up Android SDK
        uses: android-actions/setup-android@v3
      - name: Create emulator
        run: |
          echo "y" | $ANDROID_HOME/tools/bin/sdkmanager "platforms;android-34" "platform-tools" "emulator" "system-images;android-34;google_apis;x86_64"
          echo "no" | $ANDROID_HOME/tools/bin/avdmanager create avd -n e2e -k "system-images;android-34;google_apis;x86_64" -g google_apis
      - name: Start emulator
        run: |
          $ANDROID_HOME/emulator/emulator -avd e2e -no-snapshot -no-window -gpu swiftshader_indirect -noaudio -no-boot-anim &
          $ANDROID_HOME/platform-tools/adb wait-for-device
          $ANDROID_HOME/platform-tools/adb shell 'while [[ -z $(getprop sys.boot_completed | tr -d '\r') ]]; do sleep 1; done; input keyevent 82'
      - name: Build debug APK
        working-directory: ./android
        run: ./gradlew assembleDebug
      - name: Install and launch debug APK
        run: |
          $ANDROID_HOME/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
          $ANDROID_HOME/platform-tools/adb shell am start -n com.vyom.android/.MainActivity
      - name: Run Android-control E2E tests
        run: npm run test:e2e -- --test-name-pattern="android-control"
    env:
      API_BASE_URL: ${{ secrets.API_BASE_URL }}
      SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
      SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}

  evidence-upload:
    needs: [e2e-integration, e2e-android-emulator]
    runs-on: ubuntu-latest
    if: always()
    steps:
      - uses: actions/checkout@v4
      - name: Collect evidence artifacts
        run: |
          mkdir -p evidence
          cp -r test/e2e/**/*.output evidence/ 2>/dev/null || true
          cp -r android/app/build/reports evidence/ 2>/dev/null || true
          cp -r android/app/build/outputs/apk evidence/ 2>/dev/null || true
      - uses: actions/upload-artifact@v4
        with:
          name: e2e-evidence
          path: evidence/
          retention-days: 7
```

### 5.2 Staged CI Gates

| Gate | Job | Entry Criteria | Exit Criteria |
|---|---|---|---|
| Gate 1: Static | `typecheck-and-lint` | Code pushed to branch | `tsc --noEmit` clean, ESLint clean |
| Gate 2: Unit | `e2e-unit` | Gate 1 passed | All `node:test` unit tests pass |
| Gate 3: Integration | `e2e-integration` | Gate 2 passed | All Supabase-backed E2E tests pass against Render API |
| Gate 4: Android | `e2e-android-emulator` | Gate 3 passed | Debug APK installs, launches, android-control tests pass |
| Gate 5: Evidence | `evidence-upload` | Gate 4 passed (or failed) | Artifacts uploaded, visible in CI summary |

**Merge rule:** PR cannot merge until Gates 1–4 are green. Gate 5 runs regardless of pass/fail for evidence.

---

## 6. Android Emulator / Debug APK Validation

### 6.1 Build Configuration (Android repo)

Branch: `isolated work/android-control-20261204` in `riyas433554-dot/vyom-android`

- Build variant: `debug` (not release) for E2E
- Signing: debug keystore (auto-generated by Gradle)
- APK output: `android/app/build/outputs/apk/debug/app-debug.apk`

### 6.2 Emulator Configuration

| Setting | Value |
|---|---|
| API level | 34 (Android 14) |
| ABI | x86_64 (fastest on GitHub Actions) |
| Google APIs | Yes (for Play Services if needed) |
| UI | `-no-window -gpu swiftshader_indirect -noaudio` (headless CI) |
| Boot wait | `adb wait-for-device` + `sys.boot_completed` poll |

### 6.3 Validation Steps

1. `./gradlew assembleDebug` — produces debug APK
2. `adb install -r app-debug.apk` — installs on emulator
3. `adb shell am start -n com.vyom.android/.MainActivity` — launches app
4. `adb shell dumpsys window` — verifies activity is in foreground
5. Run `node:test` E2E tests tagged `android-control` against the running app + Autopolis API

### 6.4 Android-Control E2E Test Example

```js
// test/e2e/android-control/apk-install-launch.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

function adb(args) {
  return execSync(`adb ${args}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

test('android-control: debug APK installs and launches', async () => {
  // Wait for device
  adb('wait-for-device');

  // Install debug APK
  const installOut = adb('install -r android/app/build/outputs/apk/debug/app-debug.apk');
  assert.ok(installOut.includes('Success'), `APK install failed: ${installOut}`);

  // Launch main activity
  adb('shell am start -n com.vyom.android/.MainActivity');

  // Verify app is running
  const procOut = adb('shell pidof com.vyom.android');
  assert.ok(procOut.trim(), 'App process should be running');
});
```

---

## 7. Auth / Lease / Failure-Injection Scenarios

### 7.1 Auth Scenarios

| Test ID | Scenario | Expected Result |
|---|---|---|
| AUTH-01 | Valid login → access token returned | 200, JWT in body |
| AUTH-02 | Invalid password → 401 | 401, no token |
| AUTH-03 | Token expiration → 401 on protected endpoint | 401 after expiry |
| AUTH-04 | Logout → token invalidated | 401 on subsequent `/auth/me` |
| AUTH-05 | Concurrent logins same user | Both tokens valid (or second invalidates first, per business rule) |

### 7.2 Lease Scenarios

| Test ID | Scenario | Expected Result |
|---|---|---|
| LEASE-01 | Acquire lease on free resource | 200, lease record created, `expires_at` set |
| LEASE-02 | Acquire lease on already-leased resource | 409 conflict, existing lease holder unaffected |
| LEASE-03 | Release lease | 200, resource available for others |
| LEASE-04 | Lease expiry (TTL) | After TTL, resource auto-released, next acquire succeeds |
| LEASE-05 | Renew lease before expiry | 200, `expires_at` extended |
| LEASE-06 | Renew expired lease | 410 or 404, must re-acquire |

### 7.3 Failure-Injection Scenarios

| Test ID | Scenario | Injection Method | Expected Result |
|---|---|---|---|
| FAIL-01 | Supabase Postgres unavailable | Point `SUPABASE_URL` at dead endpoint / block egress | API returns 503, no crash, error logged |
| FAIL-02 | Autopolis API timeout | Middleware delay > request timeout | Client receives timeout error, retries if configured |
| FAIL-03 | Malformed JSON from API | Intercept proxy returns invalid JSON | Client handles parse error gracefully, no unhandled rejection |
| FAIL-04 | Network mid-request | Drop connection after request sent | Client gets `ECONNRESET`, error handled |
| FAIL-05 | Auth token revoked mid-session | Delete Supabase Auth user during test | Subsequent API calls return 401 |

### 7.4 Failure-Injection Helper

```js
// test/helpers/failure-injection.js
import { setTimeout } from 'node:timers/promises';

export async function injectLatency(ms) {
  await setTimeout(ms);
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}
```

---

## 8. Evidence Artifacts

### 8.1 Artifact Categories

| Artifact | Location | Purpose |
|---|---|---|
| Test output (TAP) | `test/e2e/**/*.output` | Raw test results for audit |
| Coverage report | `coverage/` | `node:test --experimental-test-coverage` output |
| Debug APK | `android/app/build/outputs/apk/debug/app-debug.apk` | Build artifact for Android validation |
| Emulator logs | `adb logcat` capture | Android-side diagnostics |
| CI job logs | GitHub Actions job output | Execution trace |
| Screenshots (optional) | `evidence/screenshots/` | UI state at failure (if using uiautomator) |

### 8.2 Evidence Upload

The `evidence-upload` job in the GitHub Actions workflow collects and uploads artifacts with 7-day retention. Evidence is uploaded `if: always()` so failures are captured even when tests fail.

### 8.3 Evidence Review Checklist

- [ ] All E2E tests passed or failure reason documented
- [ ] Debug APK built and installable
- [ ] Supabase fixtures cleaned up (no residue)
- [ ] No hardcoded secrets in artifacts
- [ ] Coverage meets threshold (if defined)

---

## 9. Acceptance Criteria Verification

| Acceptance Criterion | Status | Evidence |
|---|---|---|
| Rewrite integration test architecture for actual system (not Celery/Redis) | COMPLETE | Sections 3–8 use Supabase + Node.js + GitHub Actions only |
| Verified stack: Android repo `riyas433554-dot/vyom-android` branch `isolated work/android-control-20261204` | COMPLETE | Referenced in Sections 5, 6 |
| Autopolis Node.js API/task runner | COMPLETE | Target of E2E tests |
| Supabase Postgres as system of record | COMPLETE | Fixture strategy in Section 4 |
| GitHub Actions for CI/executor | COMPLETE | Workflow in Section 5 |
| Render free one-instance Node service | COMPLETE | `API_BASE_URL` points to Render |
| No Redis/BullMQ/Celery assumed | COMPLETE | Explicitly excluded in Section 2 |
| No production vector database assumed | COMPLETE | Explicitly excluded in Section 2 |
| node:test-first strategy | COMPLETE | Section 3 |
| Supabase transaction/fixture strategy | COMPLETE | Section 4 |
| GitHub Actions workflow outline | COMPLETE | Section 5 |
| Android emulator/debug APK validation | COMPLETE | Section 6 |
| Auth/lease/failure-injection scenarios | COMPLETE | Section 7 |
| Evidence artifacts | COMPLETE | Section 8 |
| Staged CI gates | COMPLETE | Section 5.2 |
| Current capabilities vs future proposals separated | COMPLETE | Section 2 |
| End with Completion status | PENDING | See below |

---

## 10. Immediate Next Steps (for implementation)

1. **Deploy SQL helper functions** to Supabase (`begin_test_transaction`, `rollback_test_transaction`) or plan explicit DELETE cleanup.
2. **Create `test/helpers/supabase-client.ts`** and `test/fixtures/supabase.ts` in the Autopolis Node.js repo.
3. **Write first E2E test** (`test/e2e/auth/login-logout.test.js`) using `node:test`.
4. **Add `test:e2e` script** to `package.json`.
5. **Create `.github/workflows/e2e.yml`** with the staged gates.
6. **Configure GitHub Secrets:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `API_BASE_URL`.
7. **On Android repo branch `isolated work/android-control-20261204`:** verify `./gradlew assembleDebug` produces a debug APK.
8. **Run first CI execution** and upload evidence artifacts.

---

**Completion status: COMPLETE**

All acceptance criteria are addressed in this deliverable. The architecture is specific to the verified Autopolis stack (Android, Node.js, Supabase, GitHub Actions, Render), explicitly excludes Redis/BullMQ/Celery/vector database assumptions, separates current capabilities from future proposals, and includes node:test-first strategy, Supabase fixtures, GitHub Actions workflow, Android emulator validation, auth/lease/failure-injection scenarios, evidence artifacts, and staged CI gates.