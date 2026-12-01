import React, { useEffect, useRef, useState } from "react";
import { PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

const ROW_HEIGHT = 48;
const MAX_VISIBLE_ROWS = 7;
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export function moveClassicalTrack(tracks, from, to) {
  if (from === to || from < 0 || from >= tracks.length || to < 0 || to >= tracks.length) {
    return tracks;
  }
  const reordered = [...tracks];
  const [track] = reordered.splice(from, 1);
  reordered.splice(to, 0, track);
  return reordered;
}

function DragHandle({ label, start, move, finish, onStep }) {
  const pointer = useRef(null);
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: start,
    onPanResponderMove: (_, gesture) => move(gesture.dy),
    onPanResponderRelease: () => finish(true),
    onPanResponderTerminate: () => finish(false),
    onPanResponderTerminationRequest: () => false,
  });
  const icon = <Ionicons name="reorder-three-outline" size={25} color="#1d4ed8" />;

  if (Platform.OS === "web") {
    const endPointer = (event, commit) => {
      if (pointer.current?.id !== event.pointerId) return;
      pointer.current = null;
      finish(commit);
    };
    return (
      <button
        type="button"
        aria-label={label}
        style={{
          width: 44, height: 44, display: "grid", placeItems: "center",
          border: 0, background: "transparent", cursor: "grab", touchAction: "none", userSelect: "none",
        }}
        onPointerDown={(event) => {
          if (pointer.current || !event.isPrimary || event.button !== 0 || !start()) return;
          pointer.current = { id: event.pointerId, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (pointer.current?.id === event.pointerId) move(event.clientY - pointer.current.y);
        }}
        onPointerUp={(event) => endPointer(event, true)}
        onPointerCancel={(event) => endPointer(event, false)}
        onLostPointerCapture={(event) => endPointer(event, false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && pointer.current) {
            pointer.current = null;
            finish(false);
          }
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            onStep(event.key === "ArrowUp" ? -1 : 1);
          }
        }}
      >{icon}</button>
    );
  }

  return (
    <View
      {...responder.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityActions={[{ name: "decrement", label: "Subir" }, { name: "increment", label: "Bajar" }]}
      onAccessibilityAction={({ nativeEvent }) => onStep(nativeEvent.actionName === "decrement" ? -1 : 1)}
      style={styles.handle}
    >{icon}</View>
  );
}

export function ClassicalTrackOrderButton({ onPress, disabled }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={[styles.button, disabled && styles.disabled]}>
      <Ionicons name="reorder-three-outline" size={22} color="#1d4ed8" />
      <Text style={styles.buttonText}>Reordenar elementos</Text>
    </Pressable>
  );
}

export default function ClassicalTrackOrder({ tracks, onMove, onDone }) {
  const scroll = useRef(null);
  const offset = useRef(0);
  const height = useRef(0);
  const gesture = useRef(null);
  const [drag, setDrag] = useState(null);

  const updateDrag = (current) => {
    const shift = current.dy + offset.current - current.startOffset;
    const translateY = clamp(shift, -current.from * ROW_HEIGHT,
      (tracks.length - 1 - current.from) * ROW_HEIGHT);
    current.to = current.from + Math.round(translateY / ROW_HEIGHT);
    setDrag({ from: current.from, to: current.to, translateY });
  };

  const start = (from) => {
    if (gesture.current) return false;
    gesture.current = { from, to: from, dy: 0, startOffset: offset.current };
    updateDrag(gesture.current);
    return true;
  };

  const move = (dy) => {
    const current = gesture.current;
    if (!current) return;
    current.dy = dy;
    updateDrag(current);
  };

  const finish = (commit) => {
    const current = gesture.current;
    if (!current) return;
    gesture.current = null;
    setDrag(null);
    if (commit && current.to !== current.from) onMove(current.from, current.to);
  };

  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const timer = setInterval(() => {
      const current = gesture.current;
      if (!current || Math.abs(current.dy) < 4 || !height.current) return;
      const finger = (current.from + 0.5) * ROW_HEIGHT - current.startOffset + current.dy;
      const edge = Math.min(42, height.current / 3);
      let step = 0;
      if (finger < edge && current.dy < 0) step = -10;
      if (finger > height.current - edge && current.dy > 0) step = 10;
      const next = clamp(offset.current + step, 0, Math.max(0, tracks.length * ROW_HEIGHT - height.current));
      if (next === offset.current) return;
      offset.current = next;
      scroll.current?.scrollTo({ y: next, animated: false });
      updateDrag(current);
    }, 24);
    return () => clearInterval(timer);
  }, [dragging, tracks.length]);

  return (
    <View style={styles.panel}>
      <Text style={styles.hint}>Arrastra el asa de un elemento y suéltalo en la posición deseada.</Text>
      <ScrollView
        ref={scroll}
        style={[styles.list, { height: Math.min(tracks.length, MAX_VISIBLE_ROWS) * ROW_HEIGHT }]}
        bounces={false}
        scrollEnabled={!dragging}
        onLayout={(event) => { height.current = event.nativeEvent.layout.height; }}
        onScroll={(event) => { if (!gesture.current) offset.current = event.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={16}
        removeClippedSubviews={false}
      >
        {tracks.map((track, index) => {
          const label = track.title?.trim() || `Elemento ${index + 1}`;
          const active = drag?.from === index;
          return (
            <View key={track.key || index} style={[
              styles.row,
              drag?.to === index && !active && styles.target,
              active && [styles.active, { transform: [{ translateY: drag.translateY }] }],
            ]}>
              <Text style={styles.number}>{index + 1}</Text>
              <Text style={styles.title} numberOfLines={1}>{label}</Text>
              <DragHandle
                label={`Reordenar ${label}`}
                start={() => start(index)}
                move={move}
                finish={finish}
                onStep={(direction) => {
                  const target = index + direction;
                  if (!gesture.current && target >= 0 && target < tracks.length) onMove(index, target);
                }}
              />
            </View>
          );
        })}
      </ScrollView>
      <Pressable accessibilityRole="button" onPress={onDone} style={styles.button}>
        <Text style={styles.buttonText}>Volver al editor</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flexShrink: 1, minHeight: 0, gap: 8, marginVertical: 8 },
  list: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  row: {
    height: ROW_HEIGHT, flexDirection: "row", alignItems: "center", gap: 8,
    paddingLeft: 10, paddingRight: 4, borderBottomWidth: 1, borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
  },
  target: { backgroundColor: "#dbeafe" },
  active: { backgroundColor: "#e0e7ff", zIndex: 1 },
  number: { width: 24, fontWeight: "700", color: "#475569" },
  title: { flex: 1, color: "#0f172a" },
  hint: { color: "#475569", fontSize: 13 },
  handle: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  button: {
    alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6,
    minHeight: 42, paddingHorizontal: 10, borderWidth: 1, borderColor: "#bfdbfe",
  },
  buttonText: { color: "#1d4ed8", fontWeight: "700" },
  disabled: { opacity: 0.5 },
});
