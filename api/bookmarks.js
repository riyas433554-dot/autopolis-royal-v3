import supabase from './db-client.js';
import { createBookmarksHandler } from './bookmarks-handler.js';

export { createBookmarksHandler } from './bookmarks-handler.js';

export default createBookmarksHandler({ supabaseClient: supabase });
