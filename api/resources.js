import supabase from './db-client.js';
import { createResourcesHandler } from './resources-handler.js';

export { createResourcesHandler } from './resources-handler.js';

export default createResourcesHandler({ supabaseClient: supabase });
