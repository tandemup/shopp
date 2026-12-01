import { requireFeature } from '../middleware/auth.js';
import { createPlaylistRouter } from './playlistCollection.js';

export const musicPlaylistsRouter = createPlaylistRouter('playlist', requireFeature('musicPlaylist'));
