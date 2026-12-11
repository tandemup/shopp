import React from 'react';
import NodePlaylistCollectionScreen from './NodePlaylistCollectionScreen';

export default function NodeMusicPlaylistsScreen({ onBack }) {
  return <NodePlaylistCollectionScreen
    onBack={onBack}
    collection="playlist"
  />;
}
