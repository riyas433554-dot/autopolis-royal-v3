import supabase from './db-client.js';
import { createMediaToolInputHandler } from './media-tool-input-core.js';
export default createMediaToolInputHandler({supabaseClient:supabase});
