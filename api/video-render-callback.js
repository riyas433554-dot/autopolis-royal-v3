import supabase from './db-client.js';
import { createVideoRenderCallbackHandler } from './video-render-callback-core.js';
export { createVideoRenderCallbackHandler };
export default createVideoRenderCallbackHandler({ supabaseClient: supabase });
