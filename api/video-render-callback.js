import supabase from './db-client.js';
import youtubePublishHandler from './youtube-publish.js';
import { createVideoRenderCallbackHandler } from './video-render-callback-core.js';
export { createVideoRenderCallbackHandler };
export default createVideoRenderCallbackHandler({ supabaseClient: supabase, publishHandler: youtubePublishHandler });
