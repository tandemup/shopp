import React from 'react';
import { Platform } from 'react-native';
import ChatScreen from '@/src/screens/chat/ChatScreen';
import DialogHost from '@/src/components/ui/alert/DialogHost';
import PlaybackProvider from '@/src/components/playback/PlaybackProvider';
import { useUnreadRooms } from '@/src/api/providers/node/useChatBackend';

export default function NodeChatScreen({ user, accessToken, onBack }) {
  const unreadRooms = useUnreadRooms();
  return (

      <PlaybackProvider>
        <ChatScreen unreadRooms={unreadRooms} key={user?.id} onBack={onBack} initialAlias={user?.alias} playlistOwnerId={user?.id} />
        {Platform.OS === 'web' ? <DialogHost /> : null}
      </PlaybackProvider>

  );
}
