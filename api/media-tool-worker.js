import supabase from './db-client.js';
import { createMediaToolWorkerHandler } from './media-tool-worker-core.js';

export default createMediaToolWorkerHandler({ supabaseClient: supabase });
