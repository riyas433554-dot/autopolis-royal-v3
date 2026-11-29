import supabase from './db-client.js';
import youtubePublishHandler from './youtube-publish.js';
import { createVideoRenderPublishHandler } from './video-render-publish-core.js';
export { createVideoRenderPublishHandler };
export default createVideoRenderPublishHandler({ supabaseClient: supabase, publishHandler: youtubePublishHandler });
