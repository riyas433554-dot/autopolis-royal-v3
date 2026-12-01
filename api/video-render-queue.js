import supabase from './db-client.js';
import { createVideoRenderQueueHandler } from './video-render-queue-core.js';

export { createVideoRenderQueueHandler };
export default createVideoRenderQueueHandler({ supabaseClient: supabase });
