import { Ionicons } from '@expo/vector-icons';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AudioVisualizer } from '../components/AudioVisualizer';
import { Colors } from '../constants/designSystem';
import { ApiService, AuthStorage, LocalHistoryStorage } from '../services/api';
import { GeminiService } from '../services/gemini';
import { SpeechStorage } from '../services/speechStorage';

export default function RecordingScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    scenario?: string;
    context?: string;
    mode?: string;
    pickedUri?: string;
    pickedName?: string;
    pickedMime?: string;
  }>();

  const scenarioTitle = params.scenario || 'Elevator Pitch';
  const initialContext = (['formal', 'business', 'non_formal', 'keynote'].includes(params.context || '')
    ? params.context
    : 'business') as 'formal' | 'business' | 'non_formal' | 'keynote';

  const [eventContext, setEventContext] = useState<'formal' | 'business' | 'non_formal' | 'keynote'>(
    initialContext
  );

  // Uploaded / picked audio file state
  const [selectedFileUri, setSelectedFileUri] = useState<string | null>(params.pickedUri || null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(params.pickedName || null);
  const [selectedFileMime, setSelectedFileMime] = useState<string>(params.pickedMime || 'audio/m4a');

  // Setup expo-audio recorder
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  // Session State
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [secondsElapsed, setSecondsElapsed] = useState(0);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evaluationStatusText, setEvaluationStatusText] = useState('Evaluating delivery...');

  // Target objectives based on scenario
  const [objectives, setObjectives] = useState([
    { id: '1', title: 'Hook audience in first 15 seconds', completed: true },
    { id: '2', title: 'Introduce core problem & product solution', completed: true },
    { id: '3', title: 'Deliver actionable call to action', completed: false },
  ]);

  const timerRef = useRef<any>(null);

  // Initialize Audio & Permissions
  useEffect(() => {
    (async () => {
      try {
        const perm = await AudioModule.requestRecordingPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(
            'Microphone Permission',
            'Please allow microphone access in your device settings to enable live speech analysis.'
          );
        }
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
        });
      } catch (e) {
        console.warn('Audio setup warning:', e);
      }
    })();
  }, []);

  // Timer interval
  useEffect(() => {
    if (isRecording && !isPaused) {
      timerRef.current = setInterval(() => {
        setSecondsElapsed((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isRecording, isPaused]);

  // Pick audio file
  const handlePickAudioFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        copyToCacheDirectory: true,
      });

      if (!res.canceled && res.assets && res.assets.length > 0) {
        const asset = res.assets[0];
        setSelectedFileUri(asset.uri);
        setSelectedFileName(asset.name);
        setSelectedFileMime(asset.mimeType || 'audio/m4a');
        Alert.alert('File Terpilih', `${asset.name} siap diunggah ke backend.`);
      }
    } catch (err: any) {
      Alert.alert('File Picker Error', err.message);
    }
  };

  // Start recording
  const handleStart = async () => {
    try {
      setSelectedFileUri(null);
      setSelectedFileName(null);
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setIsRecording(true);
      setIsPaused(false);
    } catch {
      setIsRecording(true);
      setIsPaused(false);
    }
  };

  // Pause / Resume
  const handleTogglePause = () => {
    if (isPaused) {
      try {
        audioRecorder.record();
      } catch {}
      setIsPaused(false);
    } else {
      try {
        audioRecorder.pause();
      } catch {}
      setIsPaused(true);
    }
  };

  const toggleObjective = (id: string) => {
    setObjectives((prev) =>
      prev.map((obj) => (obj.id === id ? { ...obj, completed: !obj.completed } : obj))
    );
  };

  // Submit to Upload.py Backend (/api/upload)
  const handleSubmitEvaluation = async () => {
    let audioUriToSubmit = selectedFileUri;
    let fileNameToSubmit = selectedFileName;
    let mimeTypeToSubmit = selectedFileMime;
    const isFileSource = !!selectedFileUri;

    // If recording was active, stop it first
    if (isRecording) {
      try {
        await audioRecorder.stop();
        audioUriToSubmit = audioRecorder.uri || null;
        fileNameToSubmit = `recording_${Date.now()}.m4a`;
        mimeTypeToSubmit = 'audio/m4a';
      } catch {}
      setIsRecording(false);
    }

    if (!audioUriToSubmit) {
      return Alert.alert(
        'Belum Ada Audio',
        'Silakan rekam suara kamu terlebih dahulu atau pilih file audio dari perangkat.'
      );
    }

    setIsEvaluating(true);
    setEvaluationStatusText('Mengunggah ke FastAPI & Menghubungkan ke Gemini 3.8...');

    const session = await AuthStorage.getSession();
    const userId = session?.userId;

    // Check if Backend is available
    if (userId) {
      try {
        setEvaluationStatusText('Gemini sedang menganalisis intonasi, pitch & filler words...');
        const selectedObjectives = objectives
          .filter((o) => o.completed)
          .map((o) => o.title);
        const keyObjectivesToSend =
          selectedObjectives.length > 0
            ? selectedObjectives
            : objectives.map((o) => o.title);

        const response = await ApiService.uploadAudio({
          userId,
          eventContext,
          sourceType: isFileSource ? 'upload' : 'recording',
          fileUri: audioUriToSubmit,
          filename: fileNameToSubmit || 'recording.m4a',
          mimeType: mimeTypeToSubmit,
          keyObjectives: keyObjectivesToSend,
        });

        await LocalHistoryStorage.saveHistoryItem(userId, {
          ...response.data,
          localAudioUri: audioUriToSubmit,
        });

        setIsEvaluating(false);
        router.replace({
          pathname: '/evaluation',
          params: { historyId: response.history_id },
        });
        return;
      } catch (backendError: any) {
        setIsEvaluating(false);
        Alert.alert(
          'Upload ke Backend Gagal',
          backendError.message || 'Tidak dapat terhubung ke server FastAPI.'
        );
        return;
      }
    }

    // Fallback: local evaluation if server is offline or user not logged in
    try {
      setEvaluationStatusText('Memproses evaluasi lokal...');
      const evaluation = await GeminiService.evaluateSpeech({
        title: `${scenarioTitle} (${eventContext})`,
        scenario: scenarioTitle,
        transcript: 'Recorded speech practice session.',
        durationSeconds: Math.max(secondsElapsed, 10),
        detectedFillers: [],
        audioUri: audioUriToSubmit,
      });

      await SpeechStorage.saveSpeech(evaluation, userId);
      setIsEvaluating(false);
      router.replace({
        pathname: '/evaluation',
        params: { id: evaluation.id },
      });
    } catch {
      setIsEvaluating(false);
      Alert.alert('Evaluation Error', 'Gagal memproses evaluasi suara. Silakan coba lagi.');
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const completedObjectivesCount = objectives.filter((o) => o.completed).length;

  const contextOptions: { id: 'formal' | 'business' | 'non_formal' | 'keynote'; label: string; desc: string }[] = [
    { id: 'formal', label: 'Formal', desc: 'Sidang skripsi, seminar, pidato resmi' },
    { id: 'business', label: 'Business', desc: 'Pitching startup, presentasi klien, meeting' },
    { id: 'non_formal', label: 'Non-Formal', desc: 'Podcast, sharing santai, storytelling' },
    { id: 'keynote', label: 'Keynote', desc: 'Pidato panggung utama, konferensi akbar' },
  ];

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Contextual Header */}
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => {
              if (isRecording) {
                Alert.alert('Exit Practice?', 'Sesi rekaman yang sedang berjalan akan dibatalkan.', [
                  { text: 'Batal', style: 'cancel' },
                  { text: 'Keluar', style: 'destructive', onPress: () => router.back() },
                ]);
              } else {
                router.back();
              }
            }}
          >
            <Ionicons name="arrow-back" size={22} color={Colors.onSurface} />
          </TouchableOpacity>

          <View style={styles.headerCenter}>
            <View style={styles.liveIndicatorRow}>
              <View
                style={[
                  styles.liveDot,
                  {
                    backgroundColor:
                      isRecording && !isPaused
                        ? Colors.tertiaryContainer
                        : selectedFileUri
                        ? Colors.secondary
                        : Colors.outline,
                  },
                ]}
              />
              <Text
                style={[
                  styles.liveLabel,
                  {
                    color:
                      isRecording && !isPaused
                        ? Colors.tertiary
                        : selectedFileUri
                        ? Colors.secondary
                        : Colors.onSurfaceVariant,
                  },
                ]}
              >
                {selectedFileUri
                  ? 'FILE AUDIO TERPILIH'
                  : isRecording
                  ? isPaused
                    ? 'PAUSED'
                    : 'LIVE RECORDING'
                  : 'READY TO RECORD / UPLOAD'}
              </Text>
            </View>
            <Text style={styles.sessionTitle} numberOfLines={1}>
              {scenarioTitle}
            </Text>
          </View>

          {/* Session Timer Pill */}
          <View style={styles.timerPill}>
            <Ionicons name="timer-outline" size={15} color={Colors.primary} />
            <Text style={styles.timerText}>{formatTime(secondsElapsed)}</Text>
            <Text style={styles.targetLimitText}>/ 5m</Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Event Context Selector (Upload.py event_context) */}
          <View style={styles.contextCard}>
            <Text style={styles.cardHeaderTitle}>Konteks Evaluasi AI (Upload.py):</Text>
            <View style={styles.contextGrid}>
              {contextOptions.map((ctx) => {
                const isActive = eventContext === ctx.id;
                return (
                  <TouchableOpacity
                    key={ctx.id}
                    style={[styles.contextOption, isActive && styles.contextOptionActive]}
                    onPress={() => setEventContext(ctx.id)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.contextLabel, isActive && styles.contextLabelActive]}>
                      {ctx.label}
                    </Text>
                    <Text
                      style={[styles.contextDesc, isActive && styles.contextDescActive]}
                      numberOfLines={1}
                    >
                      {ctx.desc}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Picked File Banner if selected */}
          {selectedFileUri && (
            <View style={styles.selectedFileCard}>
              <View style={styles.fileIconBox}>
                <Ionicons name="musical-notes" size={20} color={Colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.selectedFileName} numberOfLines={1}>
                  {selectedFileName || 'File Audio'}
                </Text>
                <Text style={styles.selectedFileHint}>Format didukung: MP3, M4A, WAV, AAC (maks 5m)</Text>
              </View>
              <TouchableOpacity onPress={() => setSelectedFileUri(null)}>
                <Ionicons name="close-circle" size={20} color={Colors.outline} />
              </TouchableOpacity>
            </View>
          )}

          {/* Acoustic Waveform & Amplitude Telemetry */}
          <View style={styles.waveformCard}>
            <View style={styles.waveformHeader}>
              <View style={styles.waveformStatusLeft}>
                <View style={styles.pulseDot} />
                <Text style={styles.waveformTitle}>Live Acoustic Amplitude</Text>
              </View>
            </View>

            {/* Dynamic Animated Bars */}
            <AudioVisualizer isRecording={isRecording && !isPaused} height={80} barCount={26} />
          </View>

          {/* Key Objectives Checklist */}
          <View style={styles.objectivesCard}>
            <View style={styles.objectivesHeader}>
              <View style={styles.iconTitleRow}>
                <Ionicons name="checkbox-outline" size={18} color={Colors.primary} />
                <Text style={styles.cardHeaderTitle}>Key Objectives Checklist</Text>
              </View>
              <Text style={styles.objectivesProgressText}>
                {completedObjectivesCount} of {objectives.length} hit
              </Text>
            </View>

            <View style={styles.objectivesList}>
              {objectives.map((obj) => (
                <TouchableOpacity
                  key={obj.id}
                  style={[styles.objectiveItem, obj.completed && styles.objectiveItemCompleted]}
                  onPress={() => toggleObjective(obj.id)}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={obj.completed ? 'checkmark-circle' : 'ellipse-outline'}
                    size={20}
                    color={obj.completed ? Colors.secondary : Colors.outline}
                  />
                  <Text
                    style={[styles.objectiveTitle, obj.completed && styles.objectiveTitleCompleted]}
                  >
                    {obj.title}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </ScrollView>

        {/* Bottom Recording & Upload Control Dock */}
        <View style={styles.bottomDock}>
          {!isRecording && !selectedFileUri ? (
            <View style={styles.dockDualRow}>
              <TouchableOpacity
                style={styles.recordStartButton}
                onPress={handleStart}
                activeOpacity={0.85}
              >
                <Ionicons name="mic" size={22} color="#FFFFFF" />
                <Text style={styles.recordStartText}>Rekam Suara</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.uploadFileBtn}
                onPress={handlePickAudioFile}
                activeOpacity={0.85}
              >
                <Ionicons name="cloud-upload-outline" size={20} color={Colors.primary} />
                <Text style={styles.uploadFileBtnText}>Pilih File</Text>
              </TouchableOpacity>
            </View>
          ) : isRecording ? (
            <View style={styles.activeDockRow}>
              <TouchableOpacity
                style={styles.dockSecondaryBtn}
                onPress={handleTogglePause}
                activeOpacity={0.85}
              >
                <Ionicons name={isPaused ? 'play' : 'pause'} size={20} color={Colors.primary} />
                <Text style={styles.dockSecondaryText}>{isPaused ? 'Resume' : 'Pause'}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dockPrimaryBtn}
                onPress={handleSubmitEvaluation}
                activeOpacity={0.85}
              >
                <Ionicons name="sparkles" size={20} color="#FFFFFF" />
                <Text style={styles.dockPrimaryText}>Kirim &amp; Evaluasi (1 Token)</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.activeDockRow}>
              <TouchableOpacity
                style={styles.dockSecondaryBtn}
                onPress={handlePickAudioFile}
                activeOpacity={0.85}
              >
                <Ionicons name="swap-horizontal" size={18} color={Colors.primary} />
                <Text style={styles.dockSecondaryText}>Ganti File</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dockPrimaryBtn}
                onPress={handleSubmitEvaluation}
                activeOpacity={0.85}
              >
                <Ionicons name="sparkles" size={20} color="#FFFFFF" />
                <Text style={styles.dockPrimaryText}>Unggah &amp; Evaluasi AI</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Evaluation Loading Modal */}
        <Modal visible={isEvaluating} transparent animationType="fade">
          <View style={styles.modalBackdrop}>
            <View style={styles.evaluatingCard}>
              <ActivityIndicator size="large" color={Colors.primary} />
              <Text style={styles.evaluatingTitle}>Backend &amp; Gemini 3.8 AI</Text>
              <Text style={styles.evaluatingSubtitle}>{evaluationStatusText}</Text>
              <View style={styles.evaluatingPill}>
                <Ionicons name="sparkles" size={14} color={Colors.primary} />
                <Text style={styles.evaluatingPillText}>Pitch Telemetry &amp; Verbatim STT</Text>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  container: {
    flex: 1,
    position: 'relative',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surfaceContainerHigh,
    backgroundColor: '#FFFFFF',
  },
  backButton: {
    padding: 6,
  },
  headerCenter: {
    flex: 1,
    marginHorizontal: 12,
  },
  liveIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  liveLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  sessionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.onSurface,
    marginTop: 1,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceContainerHigh,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9999,
    gap: 4,
  },
  timerText: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.primary,
  },
  targetLimitText: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 110,
  },
  contextCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginBottom: 12,
  },
  contextGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  contextOption: {
    flexBasis: '48%',
    flexGrow: 1,
    padding: 8,
    borderRadius: 10,
    backgroundColor: Colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  contextOptionActive: {
    backgroundColor: Colors.primaryFixed,
    borderColor: Colors.primary,
  },
  contextLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  contextLabelActive: {
    color: Colors.primary,
  },
  contextDesc: {
    fontSize: 10,
    color: Colors.onSurfaceVariant,
    marginTop: 2,
  },
  contextDescActive: {
    color: Colors.onPrimaryFixedVariant,
  },
  selectedFileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.secondaryContainer,
    gap: 10,
    marginBottom: 12,
  },
  fileIconBox: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: Colors.secondaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedFileName: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  selectedFileHint: {
    fontSize: 10,
    color: Colors.onSurfaceVariant,
    marginTop: 1,
  },
  hudGrid: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 14,
  },
  hudCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  hudCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  hudIconTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  hudCardLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.onSurfaceVariant,
  },
  statusBadgeOptimal: {
    backgroundColor: Colors.secondaryFixed,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 9999,
  },
  statusBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: Colors.onSecondaryFixedVariant,
  },
  statusBadgeAlert: {
    backgroundColor: Colors.errorContainer,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 9999,
  },
  statusBadgeAlertText: {
    fontSize: 9,
    fontWeight: '800',
    color: Colors.onErrorContainer,
  },
  hudMetricRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginVertical: 4,
  },
  hudMetricValue: {
    fontSize: 22,
    fontWeight: '800',
    color: Colors.onSurface,
  },
  hudMetricUnit: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    fontWeight: '500',
  },
  progressBarBg: {
    height: 4,
    backgroundColor: Colors.surfaceContainer,
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 4,
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 2,
  },
  fillerChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 2,
  },
  fillerPill: {
    backgroundColor: Colors.tertiaryFixed,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 9999,
  },
  fillerPillText: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.onTertiaryFixed,
  },
  waveformCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginBottom: 14,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  waveformHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  waveformStatusLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.secondary,
  },
  waveformTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  clarityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceContainer,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
    gap: 4,
  },
  clarityText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.secondary,
  },
  transcriptTeaser: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: Colors.surfaceBright,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginTop: 10,
    gap: 8,
  },
  transcriptTeaserText: {
    flex: 1,
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    lineHeight: 18,
    fontStyle: 'italic',
  },
  transcriptCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginBottom: 14,
  },
  transcriptCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  iconTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardHeaderTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  transcriptWordCount: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    fontWeight: '600',
  },
  transcriptInput: {
    minHeight: 80,
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: 10,
    padding: 12,
    fontSize: 13,
    color: Colors.onSurface,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
  quickFillersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  quickFillerHint: {
    fontSize: 11,
    color: Colors.outline,
  },
  quickFillerBtn: {
    backgroundColor: Colors.surfaceContainer,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  quickFillerBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.primary,
  },
  objectivesCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  objectivesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  objectivesProgressText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.secondary,
  },
  objectivesList: {
    gap: 8,
  },
  objectiveItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: Colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  objectiveItemCompleted: {
    backgroundColor: Colors.surfaceBright,
  },
  objectiveTitle: {
    fontSize: 12,
    color: Colors.onSurface,
    flex: 1,
    fontWeight: '500',
  },
  objectiveTitleCompleted: {
    fontWeight: '600',
    color: Colors.onSurface,
  },
  bottomDock: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: Colors.surfaceContainerHigh,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 8,
  },
  dockDualRow: {
    flexDirection: 'row',
    gap: 10,
  },
  recordStartButton: {
    flex: 3,
    backgroundColor: Colors.primary,
    height: 52,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  recordStartText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  uploadFileBtn: {
    flex: 2,
    backgroundColor: Colors.surfaceContainer,
    height: 52,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: Colors.outlineVariant,
  },
  uploadFileBtnText: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  activeDockRow: {
    flexDirection: 'row',
    gap: 12,
  },
  dockSecondaryBtn: {
    flex: 1,
    height: 50,
    borderRadius: 12,
    backgroundColor: Colors.surfaceContainer,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dockSecondaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.primary,
  },
  dockPrimaryBtn: {
    flex: 2,
    height: 50,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  dockPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(19, 27, 46, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  evaluatingCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 10,
  },
  evaluatingTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.onSurface,
    marginTop: 16,
  },
  evaluatingSubtitle: {
    fontSize: 13,
    color: Colors.onSurfaceVariant,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 18,
  },
  evaluatingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surfaceContainer,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 9999,
    marginTop: 16,
  },
  evaluatingPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
});
