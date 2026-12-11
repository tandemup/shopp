import React from 'react';
import NodePlaylistCollectionScreen from './NodePlaylistCollectionScreen';

export default function NodeClassicalPlaylistsScreen({ onBack }) {
  return <NodePlaylistCollectionScreen
    onBack={onBack}
    collection="classical"
  />;
}
