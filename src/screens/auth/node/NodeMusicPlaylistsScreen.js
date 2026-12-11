import React from 'react';
import NodePlaylistCollectionScreen from './NodePlaylistCollectionScreen';

export default function NodeMusicPlaylistsScreen({ onBack, playlistOwnerId }) {
  return <NodePlaylistCollectionScreen
    onBack={onBack}
    playlistOwnerId={playlistOwnerId}
    collection="playlist"
  />;
}
