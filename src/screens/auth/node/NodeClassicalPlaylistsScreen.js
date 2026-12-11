import React from 'react';
import NodePlaylistCollectionScreen from './NodePlaylistCollectionScreen';

export default function NodeClassicalPlaylistsScreen({ onBack, playlistOwnerId }) {
  return <NodePlaylistCollectionScreen
    onBack={onBack}
    playlistOwnerId={playlistOwnerId}
    collection="classical"
  />;
}
