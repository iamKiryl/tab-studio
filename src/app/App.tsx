import { useCallback, useMemo, useState } from "react";
import { DrumMonitor } from "../components/drums/DrumMonitor";
import { GuitarInputPanel } from "../components/guitar/GuitarInputPanel";
import { tunerTuning } from "../features/guitar-input/tunerTarget";
import { useGuitarInput } from "../features/guitar-input/useGuitarInput";
import { AppLayout } from "../components/layout/AppLayout";
import { PlayerControls } from "../components/player/PlayerControls";
import { SectionNavigator } from "../components/song/SectionNavigator";
import { SongImportButton } from "../components/song/SongImportButton";
import { FretboardViewer } from "../components/fretboard/FretboardViewer";
import { TabViewer } from "../components/tab/TabViewer";
import { TrackList } from "../components/tracks/TrackList";
import { demoSong } from "../data/demoSong";
import { usePlaybackEngine } from "../features/playback/usePlaybackEngine";
import { useReaderShortcuts } from "../features/playback/useReaderShortcuts";
import { useSongAudio } from "../features/playback/useSongAudio";
import { createInitialTrackMix, getTrackById } from "../features/song-reader/songSelectors";
import type { FretboardNoteDisplay, FretboardOrientation, Song, TrackMix } from "../types/song";
import { isFrettedTrack } from "../utils/guitar";
import { getSectionAtBeat, measureBeatRange, sectionEndBeat, sectionStartBeat } from "../utils/musicTime";

export function App() {
  const [song, setSong] = useState<Song>(demoSong);
  const [sourceName, setSourceName] = useState("Built-in demo");
  const [selectedTrackId, setSelectedTrackId] = useState(song.tracks[0].id);
  const [trackMix, setTrackMix] = useState<TrackMix>(() => createInitialTrackMix(song));
  const [fretboardOrientation, setFretboardOrientation] = useState<FretboardOrientation>("horizontal");
  const [fretboardNoteDisplay, setFretboardNoteDisplay] = useState<FretboardNoteDisplay>("both");
  const playback = usePlaybackEngine(song);
  const selectedTrack = useMemo(() => getTrackById(song, selectedTrackId), [selectedTrackId, song]);
  const currentSectionId = getSectionAtBeat(song, playback.currentBeat)?.id ?? null;
  const activeLoopRange = useMemo(() => {
    if (playback.loopMeasureNumber !== null) {
      return measureBeatRange(song, playback.loopMeasureNumber);
    }

    if (playback.loopSectionId) {
      const section = song.sections.find((candidate) => candidate.id === playback.loopSectionId);
      if (section) {
        return {
          startBeat: sectionStartBeat(song, section),
          endBeat: sectionEndBeat(song, section),
        };
      }
    }

    return undefined;
  }, [playback.loopMeasureNumber, playback.loopSectionId, song]);

  const songAudio = useSongAudio(
    song,
    trackMix,
    playback,
    playback.isPlaying,
    playback.speed,
    activeLoopRange,
  );
  const guitarInput = useGuitarInput(songAudio.audioContext);
  useReaderShortcuts({
    song,
    currentBeat: playback.currentBeat,
    loopSectionId: playback.loopSectionId,
    onTogglePlay: playback.togglePlay,
    onPrepareAudio: songAudio.prepareAudio,
    onSeek: playback.seek,
    onLoopSectionChange: playback.setLoopSectionId,
  });

  const toggleMute = useCallback((trackId: string) => {
    setTrackMix((current) => ({
      ...current,
      [trackId]: {
        ...current[trackId],
        muted: !current[trackId]?.muted,
        solo: current[trackId]?.solo ?? false,
        volume: current[trackId]?.volume ?? 0.9,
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
        volume: current[trackId]?.volume ?? 0.9,
      },
    }));
  }, []);

  const setTrackVolume = useCallback((trackId: string, volume: number) => {
    setTrackMix((current) => ({
      ...current,
      [trackId]: {
        muted: current[trackId]?.muted ?? false,
        solo: current[trackId]?.solo ?? false,
        volume,
      },
    }));
  }, []);

  const loadSong = useCallback((nextSong: Song, fileName: string) => {
    setSong(nextSong);
    setSourceName(fileName);
    setSelectedTrackId(nextSong.tracks[0].id);
    setTrackMix(createInitialTrackMix(nextSong));
  }, []);

  return (
    <AppLayout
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
        />
      }
      sidebar={
        <>
          <GuitarInputPanel input={guitarInput} tuning={tunerTuning(selectedTrack)} />
          <TrackList
            song={song}
            sourceName={sourceName}
            audioBackend={songAudio.backend}
            selectedTrackId={selectedTrackId}
            trackMix={trackMix}
            onSelectTrack={setSelectedTrackId}
            onToggleMute={toggleMute}
            onToggleSolo={toggleSolo}
            onVolumeChange={setTrackVolume}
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
          <div className="sticky top-[var(--header-height)] z-20 min-w-0">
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
                orientation={fretboardOrientation}
                noteDisplay={fretboardNoteDisplay}
                onOrientationChange={setFretboardOrientation}
                onNoteDisplayChange={setFretboardNoteDisplay}
              />
            )}
          </div>
        )}
        <TabViewer song={song} track={selectedTrack} currentBeat={playback.currentBeat} onSeek={playback.seek} />
      </div>
    </AppLayout>
  );
}
