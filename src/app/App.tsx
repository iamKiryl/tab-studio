import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DrumMonitor } from "../components/drums/DrumMonitor";
import { GuitarInputPanel } from "../components/guitar/GuitarInputPanel";
import { dbToGain, GUITAR_GAIN_DB, reportedRoundTripMs, SONG_LEVEL_DB } from "../features/guitar-input/inputSignal";
import { useTake } from "../features/recording/useTake";
import { useSoundBank } from "../features/sound-bank/useSoundBank";
import { useNoteCheck } from "../features/note-check/useNoteCheck";
import { rackLatencyMs } from "../features/recording/rackLatency";
import { TRACK_TUNING, TUNING_PRESETS } from "../features/guitar-input/tunerTarget";
import { useGuitarDrop } from "../features/guitar-drop/useGuitarDrop";
import { useGuitarInput, type GuitarInputSettings } from "../features/guitar-input/useGuitarInput";
import { useGuitarEffects } from "../features/effects/useGuitarEffects";
import { useTrackEffects } from "../features/effects/useTrackEffects";
import { setMasterRoom, setMasterVolume, setSongLevel } from "../features/playback/songLevel";
import { MASTER_DB, MASTER_ROOM } from "../features/playback/mixLevels";
import { importSongFile } from "../features/song-import/importSongFile";
import { forgetLastSong, loadLastSong, saveLastSong } from "../features/settings/lastSong";
import {
  isBoolean,
  isNumberIn,
  isOneOf,
  isSongMixes,
  isStringOrNull,
  readSetting,
  rememberMix,
  restoreMix,
  usePersistentState,
  writeSetting,
  type Validator,
} from "../features/settings/settings";
import { AppLayout } from "../components/layout/AppLayout";
import { PlayerControls } from "../components/player/PlayerControls";
import { PracticePanel } from "../components/player/PracticePanel";
import { SectionNavigator } from "../components/song/SectionNavigator";
import { SongImportButton } from "../components/song/SongImportButton";
import { FretboardViewer } from "../components/fretboard/FretboardViewer";
import { TabViewer } from "../components/tab/TabViewer";
import { TrackList } from "../components/tracks/TrackList";
import { demoSong } from "../data/demoSong";
import { usePlaybackEngine } from "../features/playback/usePlaybackEngine";
import { SPEEDS } from "../features/practice/tempoTrainer";
import { useTempoTrainer } from "../features/practice/useTempoTrainer";
import { useReaderShortcuts } from "../features/playback/useReaderShortcuts";
import { useSongAudio } from "../features/playback/useSongAudio";
import { createInitialTrackMix, getTrackById, withPlayAlong } from "../features/song-reader/songSelectors";
import type { FretboardNoteDisplay, FretboardOrientation, FretboardSize, PaperTheme, Song, Track, TrackMix } from "../types/song";
import { isFrettedTrack } from "../utils/guitar";
import { getSectionAtBeat } from "../utils/musicTime";

const isSpeed: Validator<number> = (value) => (SPEEDS.includes(value as number) ? (value as number) : undefined);
const isTunerPreset = isOneOf(TRACK_TUNING, ...TUNING_PRESETS.map((preset) => preset.id));
const isChannel = isNumberIn(0, 63);
const isGuitarGain = isNumberIn(GUITAR_GAIN_DB.min, GUITAR_GAIN_DB.max);

/** The song's default mix with the one saved for it, if any. */
function savedMixFor(song: Song): TrackMix {
  return restoreMix(createInitialTrackMix(song), readSetting("mixes", isSongMixes, {})[song.id]);
}

function savedGuitarInput(): GuitarInputSettings {
  return {
    deviceId: readSetting("guitar-device", isStringOrNull, null),
    channel: readSetting("guitar-channel", isChannel, 0),
    monitorGainDb: readSetting("guitar-gain-db", isGuitarGain, GUITAR_GAIN_DB.default),
  };
}

export function App() {
  const [song, setSong] = useState<Song>(demoSong);
  const [sourceName, setSourceName] = useState("Built-in demo");
  const [selectedTrackId, setSelectedTrackId] = useState(song.tracks[0].id);
  const [trackMix, setTrackMix] = useState<TrackMix>(() => savedMixFor(song));
  const [playAlongTrackId, setPlayAlongTrackId] = useState<string | null>(null);
  const [fretboardOrientation, setFretboardOrientation] = usePersistentState<FretboardOrientation>(
    "fretboard-orientation",
    isOneOf("horizontal", "vertical"),
    "horizontal",
  );
  const [fretboardSize, setFretboardSize] = usePersistentState<FretboardSize>(
    "fretboard-size",
    isOneOf("fit", "large"),
    "fit",
  );
  const [fretboardNoteDisplay, setFretboardNoteDisplay] = usePersistentState<FretboardNoteDisplay>(
    "fretboard-notes",
    isOneOf("fret", "note"),
    "note",
  );
  const [paper, setPaper] = usePersistentState<PaperTheme>("paper", isOneOf("dark", "light"), "dark");
  const [songLevelDb, setSongLevelDb] = usePersistentState(
    "song-level-db",
    isNumberIn(SONG_LEVEL_DB.min, SONG_LEVEL_DB.max),
    SONG_LEVEL_DB.default,
  );
  const [masterDb, setMasterDb] = usePersistentState(
    "master-volume-db",
    isNumberIn(MASTER_DB.min, MASTER_DB.max),
    MASTER_DB.default,
  );
  const [roomPercent, setRoomPercent] = usePersistentState(
    "master-room",
    isNumberIn(MASTER_ROOM.min, MASTER_ROOM.max),
    MASTER_ROOM.default,
  );
  const [practiceOpen, setPracticeOpen] = usePersistentState("practice-open", isBoolean, false);
  const [tunerPresetId, setTunerPresetId] = usePersistentState("tuner-tuning", isTunerPreset, TRACK_TUNING);
  const [initialSpeed] = useState(() => readSetting("speed", isSpeed, 1));
  const playback = usePlaybackEngine(song, initialSpeed);
  const selectedTrack = useMemo(() => getTrackById(song, selectedTrackId), [selectedTrackId, song]);
  const currentSectionId = getSectionAtBeat(song, playback.currentBeat)?.id ?? null;
  const playAlongTrack = playAlongTrackId ? song.tracks.find((track) => track.id === playAlongTrackId) : undefined;
  // What is heard: the mix with the track the player plays themself silenced.
  const heardMix = useMemo(() => withPlayAlong(trackMix, playAlongTrack?.id ?? null), [playAlongTrack, trackMix]);
  const guitarEffects = useGuitarEffects(song.tempo);
  const trackEffects = useTrackEffects(song, guitarEffects);
  const soundBank = useSoundBank();
  const songAudio = useSongAudio(
    song,
    heardMix,
    playback,
    playback.isPlaying,
    playback.speed,
    playback.loopRange,
    trackEffects.effects,
    soundBank.bank,
  );
  const [initialGuitarInput] = useState(savedGuitarInput);
  const trackEffectsProps = useMemo(
    () => ({
      supported: songAudio.trackEffectsSupported,
      enabled: (track: Track) => trackEffects.effects[track.id]?.enabled ?? false,
      toggle: trackEffects.toggle,
      panelFor: trackEffects.panelFor,
    }),
    [songAudio.trackEffectsSupported, trackEffects.effects, trackEffects.panelFor, trackEffects.toggle],
  );
  const guitarDrop = useGuitarDrop();
  const guitarInserts = useMemo(() => [guitarDrop.pedal, guitarEffects.rack], [guitarDrop.pedal, guitarEffects.rack]);
  const guitarInput = useGuitarInput(songAudio.audioContext, initialGuitarInput, guitarInserts);
  const guitarOn = guitarInput.status === "on";
  // A take is moved back by the round trip: measured with a cable if it was, else as reported.
  const roundTrip = useMemo(() => {
    if (guitarInput.measuredMs !== null && guitarInput.measuredMs >= 0) {
      return { ms: guitarInput.measuredMs, measured: true };
    }
    return guitarInput.latency ? { ms: reportedRoundTripMs(guitarInput.latency), measured: false } : null;
  }, [guitarInput.latency, guitarInput.measuredMs]);
  const measureEffectsLatency = useCallback(
    () => (songAudio.audioContext ? rackLatencyMs(guitarEffects.rack, songAudio.audioContext.sampleRate, guitarDrop.pedal) : Promise.resolve(0)),
    [guitarDrop.pedal, guitarEffects.rack, songAudio.audioContext],
  );
  const take = useTake({
    songId: song.id,
    songTitle: song.title,
    context: songAudio.audioContext,
    inputOn: guitarOn,
    readRecordSource: guitarInput.readRecordSource,
    roundTripMs: roundTrip?.ms ?? null,
    measureEffectsLatencyMs: measureEffectsLatency,
    subscribeRuns: songAudio.subscribeRuns,
    isPlaying: playback.isPlaying,
    speed: playback.speed,
    readCurrentBeat: playback.readCurrentBeat,
    togglePlay: playback.togglePlay,
    seek: playback.seek,
    setSpeed: playback.setSpeed,
    playbackGain: dbToGain(guitarInput.monitorGainDb),
  });
  const noteCheck = useNoteCheck({
    song,
    track: selectedTrack,
    context: songAudio.audioContext,
    inputOn: guitarOn,
    readCheckSource: guitarInput.readCheckSource,
    roundTripMs: roundTrip?.ms ?? null,
    subscribeRuns: songAudio.subscribeRuns,
    shift: guitarDrop.shift,
  });
  const trainer = useTempoTrainer({
    loopRange: playback.loopRange,
    setSpeed: playback.setSpeed,
    setRoundEndListener: playback.setRoundEndListener,
    noteCheck,
  });

  // The song is turned down against the guitar only while the guitar is connected.
  useEffect(() => {
    setSongLevel(guitarOn ? dbToGain(songLevelDb) : 1);
  }, [guitarOn, songLevelDb]);

  useEffect(() => setMasterVolume(dbToGain(masterDb)), [masterDb]);
  useEffect(() => setMasterRoom(roomPercent / 100), [roomPercent]);

  useEffect(() => writeSetting("speed", playback.speed), [playback.speed]);
  useEffect(() => writeSetting("mixes", rememberMix(readSetting("mixes", isSongMixes, {}), song.id, trackMix)), [song.id, trackMix]);
  useEffect(() => {
    if (guitarInput.deviceId) {
      writeSetting("guitar-device", guitarInput.deviceId);
    }
  }, [guitarInput.deviceId]);
  useEffect(() => writeSetting("guitar-channel", guitarInput.channel), [guitarInput.channel]);
  useEffect(() => writeSetting("guitar-gain-db", guitarInput.monitorGainDb), [guitarInput.monitorGainDb]);
  useReaderShortcuts({
    song,
    track: selectedTrack,
    currentBeat: playback.currentBeat,
    loopSectionId: playback.loopSectionId,
    onTogglePlay: playback.togglePlay,
    onPrepareAudio: songAudio.prepareAudio,
    onSeek: playback.seek,
    onLoopSectionChange: playback.setLoopSectionId,
    onMarkLoopStart: playback.setLoopStart,
    onMarkLoopEnd: playback.setLoopEnd,
  });

  const toggleMute = useCallback((trackId: string) => {
    setTrackMix((current) => ({
      ...current,
      [trackId]: {
        ...current[trackId],
        muted: !current[trackId]?.muted,
        solo: current[trackId]?.solo ?? false,
        volume: current[trackId]?.volume ?? 1,
      },
    }));
  }, []);

  const toggleSolo = useCallback((trackId: string) => {
    setTrackMix((current) => ({
      ...current,
      [trackId]: {
        ...current[trackId],
        muted: current[trackId]?.muted ?? false,
        solo: !current[trackId]?.solo,
        volume: current[trackId]?.volume ?? 1,
      },
    }));
  }, []);

  const setTrackVolume = useCallback((trackId: string, volume: number) => {
    setTrackMix((current) => ({
      ...current,
      [trackId]: {
        ...current[trackId],
        muted: current[trackId]?.muted ?? false,
        solo: current[trackId]?.solo ?? false,
        volume,
      },
    }));
  }, []);

  const setTrackPan = useCallback((trackId: string, pan: number) => {
    setTrackMix((current) => ({
      ...current,
      [trackId]: { ...(current[trackId] ?? { muted: false, solo: false, volume: 1 }), pan },
    }));
  }, []);

  const showSong = useCallback((nextSong: Song, fileName: string) => {
    setSong(nextSong);
    setSourceName(fileName);
    setSelectedTrackId(nextSong.tracks[0].id);
    setTrackMix(savedMixFor(nextSong));
    setPlayAlongTrackId(null);
  }, []);

  // A score opened by hand wins over the last one being restored.
  const openedByHand = useRef(false);
  const loadSong = useCallback(
    (nextSong: Song, fileName: string, file: File) => {
      openedByHand.current = true;
      showSong(nextSong, fileName);
      void saveLastSong(file);
    },
    [showSong],
  );

  // Open the last score again.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const file = await loadLastSong();
      if (!file || cancelled || openedByHand.current) {
        return;
      }
      try {
        const restored = await importSongFile(file);
        if (!cancelled && !openedByHand.current) {
          showSong(restored, file.name);
        }
      } catch {
        // It no longer opens (a newer alphaTab, a damaged copy): start from the demo next time.
        void forgetLastSong();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showSong]);

  return (
    <AppLayout
      paper={paper}
      header={
        <PlayerControls
          song={song}
          currentBeat={playback.currentBeat}
          isPlaying={playback.isPlaying}
          isCountingIn={playback.isCountingIn}
          countInRemaining={playback.countInRemaining}
          speed={playback.speed}
          loopSectionId={playback.loopSectionId}
          loopMeasureNumber={playback.loopMeasureNumber}
          countInEnabled={playback.countInEnabled}
          metronomeEnabled={playback.metronomeEnabled}
          onTogglePlay={playback.togglePlay}
          onStop={playback.stop}
          onSeek={playback.seek}
          onSpeedChange={playback.setSpeed}
          onLoopSectionChange={playback.setLoopSectionId}
          onLoopMeasureChange={playback.setLoopMeasureNumber}
          onCountInEnabledChange={playback.setCountInEnabled}
          onMetronomeEnabledChange={playback.setMetronomeEnabled}
          onPrepareAudio={songAudio.prepareAudio}
          songImport={<SongImportButton onSongLoaded={loadSong} />}
          practiceOpen={practiceOpen}
          onPracticeOpenChange={setPracticeOpen}
          practice={
            <PracticePanel
              song={song}
              currentBeat={playback.currentBeat}
              speed={playback.speed}
              marks={playback.loopMarks}
              looping={playback.loopRange !== undefined}
              trainer={trainer}
              onMarkStart={playback.setLoopStart}
              onMarkEnd={playback.setLoopEnd}
              onClearMarks={playback.clearLoopMarks}
            />
          }
        />
      }
      sidebarNote={selectedTrack.name}
      sidebar={
        <>
          <GuitarInputPanel
            input={guitarInput}
            track={selectedTrack}
            playAlongTrack={playAlongTrack}
            onPlayAlongChange={setPlayAlongTrackId}
            songLevelDb={songLevelDb}
            onSongLevelChange={setSongLevelDb}
            tunerPresetId={tunerPresetId}
            onTunerPresetChange={setTunerPresetId}
            drop={guitarDrop}
            effects={guitarEffects}
            take={take}
            roundTrip={roundTrip}
            noteCheck={noteCheck}
            onSelectTrack={setSelectedTrackId}
          />
          <TrackList
            song={song}
            sourceName={sourceName}
            audioBackend={songAudio.backend}
            soundBank={soundBank}
            bankInUse={songAudio.bankInUse}
            selectedTrackId={selectedTrackId}
            trackMix={trackMix}
            playAlongTrackId={playAlongTrack?.id ?? null}
            onSelectTrack={setSelectedTrackId}
            onToggleMute={toggleMute}
            onToggleSolo={toggleSolo}
            onVolumeChange={setTrackVolume}
            onPanChange={setTrackPan}
            masterDb={masterDb}
            roomPercent={roomPercent}
            onMasterDbChange={setMasterDb}
            onRoomChange={setRoomPercent}
            trackEffects={trackEffectsProps}
            playing={playback.isPlaying}
            readTrackPeaks={songAudio.readTrackPeaks}
          />
        </>
      }
      footer={
        <SectionNavigator
          song={song}
          currentSectionId={currentSectionId}
          loopSectionId={playback.loopSectionId}
          onSeek={playback.seek}
          onLoopSectionChange={playback.setLoopSectionId}
        />
      }
    >
      <div className="min-w-0 space-y-3">
        {(isFrettedTrack(selectedTrack) || selectedTrack.instrument === "drums") && (
          <div data-monitor-holder className="sticky top-[var(--header-height)] z-20 min-w-0 flat:static">
            {selectedTrack.instrument === "drums" ? (
              <DrumMonitor
                song={song}
                track={selectedTrack}
                currentBeat={playback.currentBeat}
                onSeek={playback.seek}
              />
            ) : (
              <FretboardViewer
                song={song}
                track={selectedTrack}
                currentBeat={playback.currentBeat}
                loopRange={playback.loopRange}
                readMeasuresAhead={songAudio.readMeasuresAhead}
                orientation={fretboardOrientation}
                size={fretboardSize}
                noteDisplay={fretboardNoteDisplay}
                onOrientationChange={setFretboardOrientation}
                onSizeChange={setFretboardSize}
                onNoteDisplayChange={setFretboardNoteDisplay}
              />
            )}
          </div>
        )}
        <TabViewer
          song={song}
          track={selectedTrack}
          currentBeat={playback.currentBeat}
          isPlaying={playback.isPlaying}
          onSeek={playback.seek}
          verdicts={noteCheck.verdicts}
          loopMarks={playback.loopMarks}
          paper={paper}
          onPaperChange={setPaper}
        />
      </div>
    </AppLayout>
  );
}
