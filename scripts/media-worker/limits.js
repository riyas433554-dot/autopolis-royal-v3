const HARD_LIMITS=Object.freeze({slots:2,maxJobs:1});
function positiveInteger(value,fallback,hardLimit){if(value===undefined||value===null||String(value).trim()==='')return fallback;const parsed=Number(value);if(!Number.isSafeInteger(parsed)||parsed<1)return fallback;return Math.min(parsed,hardLimit);}
export function resolveWorkerLimits(env={}){return {slots:positiveInteger(env.MEDIA_WORKER_SLOTS,2,HARD_LIMITS.slots),maxJobs:positiveInteger(env.MEDIA_WORKER_MAX_JOBS,1,HARD_LIMITS.maxJobs)};}
