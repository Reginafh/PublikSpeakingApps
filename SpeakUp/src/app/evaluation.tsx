import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScoreGauge } from '../components/ScoreGauge';
import { Colors } from '../constants/designSystem';
import {
  ApiService,
  AuthStorage,
  LocalHistoryItem,
  LocalHistoryStorage,
} from '../services/api';
import { SpeechEvaluation, SpeechStorage } from '../services/speechStorage';

export default function EvaluationScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; historyId?: string }>();
  const [localSpeech, setLocalSpeech] = useState<SpeechEvaluation | null>(null);
  const [backendRecord, setBackendRecord] = useState<LocalHistoryItem | null>(null);
  const [loading, setLoading] = useState(true);

  const playableUri = backendRecord?.localAudioUri || localSpeech?.audioUri || '';
  // Audio player setup (for local playback if available)
  const player = useAudioPlayer(playableUri);
  const playerStatus = useAudioPlayerStatus(player);
  const isPlaying = playerStatus.playing;

  useEffect(() => {
    (async () => {
      setLoading(true);
      const session = await AuthStorage.getSession();
      const uid = session?.userId;

      // 1. If historyId is provided, check per-user local storage first, then backend detail
      if (params.historyId) {
        if (uid) {
          const cached = await LocalHistoryStorage.getHistoryItem(uid, params.historyId);
          if (cached) {
            setBackendRecord(cached);
            setLoading(false);
            return;
          }
        }
        try {
          const res = await ApiService.getHistoryDetail(params.historyId);
          if (res?.data) {
            setBackendRecord(res.data);
            if (uid) {
              await LocalHistoryStorage.saveHistoryItem(uid, res.data);
            }
            setLoading(false);
            return;
          }
        } catch (err: any) {
          console.warn('Backend history detail error:', err.message);
        }
      }

      // 2. If local id is provided
      if (params.id) {
        const found = await SpeechStorage.getSpeechById(params.id, uid);
        if (found) {
          setLocalSpeech(found);
          setLoading(false);
          return;
        }
      }

      // 3. Fallback: load recent local speech for this user
      const list = await SpeechStorage.getSpeeches(uid);
      if (list.length > 0) {
        setLocalSpeech(list[0]);
      }
      setLoading(false);
    })();
  }, [params.id, params.historyId]);

  const togglePlayback = () => {
    if (!playableUri) {
      Alert.alert(
        'Audio Playback',
        'File audio lokal tidak tersedia di perangkat untuk sesi ini.'
      );
      return;
    }
    if (isPlaying) {
      player.pause();
    } else {
      player.play();
    }
  };

  const handleShare = async () => {
    const scoreToShare = extractedScore;
    const scenarioToShare = backendRecord ? backendRecord.event_context.toUpperCase() : localSpeech?.scenario;
    try {
      await Share.share({
        message: `Saya mendapatkan skor evaluasi ${scoreToShare}/100 untuk sesi ${scenarioToShare} di SpeakUp Vocal Intelligence! 🎙️✨`,
      });
    } catch {}
  };

  const handleReRecord = () => {
    router.replace({
      pathname: '/recording',
      params: {
        scenario: backendRecord ? `Sesi ${backendRecord.event_context.toUpperCase()}` : localSpeech?.scenario,
      },
    });
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.loadingText}>Memuat hasil evaluasi Gemini...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // Extract score from backend speech_review if available
  const extractScoreFromReview = (text?: string): number => {
    if (!text) return 85;
    // Match "Skor Keseluruhan: 88" or "88/100" or "**88**"
    const scoreMatch = text.match(/(?:skor\s*(?:keseluruhan)?\D*(\d{1,3}))|(\d{1,3})\s*\/\s*100/i);
    if (scoreMatch) {
      const val = parseInt(scoreMatch[1] || scoreMatch[2], 10);
      if (val >= 0 && val <= 100) return val;
    }
    return 85;
  };

  const extractedScore = backendRecord
    ? typeof backendRecord.review?.overall_score === 'number'
      ? Math.min(100, Math.max(0, backendRecord.review.overall_score))
      : extractScoreFromReview(backendRecord.speech_review)
    : localSpeech?.overallScore ?? 85;

  const durationText = backendRecord
    ? `${Math.floor(backendRecord.duration_seconds / 60)}m ${Math.round(backendRecord.duration_seconds % 60)}s`
    : localSpeech?.durationDisplay || '2m 15s';

  const titleText = backendRecord
    ? backendRecord.file_name ||
      backendRecord.filename ||
      `Evaluasi ${(backendRecord.event_context || 'UMUM').toUpperCase()}`
    : localSpeech?.title || 'Speech Evaluation';

  const contextLabel = backendRecord
    ? (backendRecord.event_context || 'UMUM').toUpperCase()
    : localSpeech?.scenario || 'SESSION';

  const backendTranscript =
    backendRecord?.transcript || backendRecord?.annotated_transcript || '';

  // Compute Speaking Pace (WPM) & Filler Words for Evaluation UI
  const computedMetrics = (() => {
    if (backendRecord) {
      const review = backendRecord.review;
      const clean = backendTranscript.replace(/[\^\\~\-!?]/g, ' ');
      const words = clean.trim().split(/\s+/).filter(Boolean);
      const mins = Math.max((backendRecord.duration_seconds || 60) / 60, 0.1);
      const fallbackWpm = words.length > 0 ? Math.round(words.length / mins) : 0;
      const wpm =
        typeof review?.wpm === 'number'
          ? review.wpm
          : typeof backendRecord.wpm === 'number'
          ? backendRecord.wpm
          : fallbackWpm;

      const breakdown =
        review?.filler_words_breakdown || backendRecord.filler_words || [];

      if (breakdown.length > 0 || typeof review?.total_filler_words === 'number' || typeof backendRecord.total_filler_words === 'number') {
        const total =
          review?.total_filler_words ??
          backendRecord.total_filler_words ??
          breakdown.reduce((sum, item) => sum + (item.count || 0), 0);
        return {
          wpm,
          wpmStatus: review?.wpm_status,
          fillerCount: total,
          fillerList: breakdown.map((item) => `"${item.word}" (${item.count}x)`),
        };
      }

      const fillerMatches =
        clean.match(/\b(um|uh|eh|ee|emm|erm|anu|like|you know|actually|basically|gitu)\b/gi) || [];
      const uniqueFillers = Array.from(new Set(fillerMatches.map((w) => w.toLowerCase())));
      return {
        wpm,
        wpmStatus: review?.wpm_status,
        fillerCount: fillerMatches.length,
        fillerList: uniqueFillers.map((w) => `"${w}"`),
      };
    }
    return {
      wpm: localSpeech?.wpm ?? 0,
      wpmStatus: undefined as string | undefined,
      fillerCount: localSpeech?.fillerWordsCount ?? 0,
      fillerList: Array.from(new Set((localSpeech?.fillerWords || []).map((f) => `"${f.word}"`))),
    };
  })();

  // Render annotated transcript with pitch tokens (^, \, ~, -, !, ?)
  const renderAnnotatedTranscript = (rawText: string) => {
    const tokens = rawText.split(/(\^|\\|~|-|!|\?)/g);

    return (
      <View style={styles.annotatedBox}>
        <Text style={styles.annotatedProse}>
          {tokens.map((token, idx) => {
            if (token === '^') {
              return (
                <Text key={idx} style={styles.pitchBadgeUp}>
                  {' '}▲ Naik{' '}
                </Text>
              );
            }
            if (token === '\\') {
              return (
                <Text key={idx} style={styles.pitchBadgeDown}>
                  {' '}▼ Turun{' '}
                </Text>
              );
            }
            if (token === '~') {
              return (
                <Text key={idx} style={styles.pitchBadgeWaver}>
                  {' '}〰 Gemetar{' '}
                </Text>
              );
            }
            if (token === '-') {
              return (
                <Text key={idx} style={styles.pitchBadgeFlat}>
                  {' '}― Datar{' '}
                </Text>
              );
            }
            if (token === '!') {
              return (
                <Text key={idx} style={styles.pitchBadgeStress}>
                  {' '}✦ Tegas{' '}
                </Text>
              );
            }
            if (token === '?') {
              return (
                <Text key={idx} style={styles.pitchBadgeQuestion}>
                  {' '}? Tanya{' '}
                </Text>
              );
            }
            return <Text key={idx}>{token}</Text>;
          })}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Top Header */}
        <View style={styles.header}>
          <TouchableOpacity style={styles.backButton} onPress={() => router.replace('/Homepage')}>
            <Ionicons name="arrow-back" size={22} color={Colors.onSurface} />
          </TouchableOpacity>

          <View style={styles.headerCenter}>
            <View style={styles.scenarioDotRow}>
              <View style={styles.activeDot} />
              <Text style={styles.headerScenarioText}>{contextLabel}</Text>
            </View>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {titleText}
            </Text>
          </View>

          <View style={styles.geminiBadge}>
            <Ionicons name="sparkles" size={13} color={Colors.primary} />
            <Text style={styles.geminiBadgeText}>Gemini 3.8</Text>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {/* Hero Score Gauge Bento Card */}
          <View style={styles.heroScoreCard}>
            <View style={styles.glowSecondary} />
            <View style={styles.glowPrimary} />

            <View style={styles.heroScoreCenter}>
              <View style={styles.gaugeWrapper}>
                <ScoreGauge score={extractedScore} size={150} strokeWidth={12} />
              </View>

              <View style={styles.classificationPill}>
                <Ionicons name="checkmark-circle" size={16} color={Colors.onPrimaryFixed} />
                <Text style={styles.classificationText}>
                  {extractedScore >= 85 ? 'Proficient Speaker' : extractedScore >= 70 ? 'Competent Delivery' : 'Needs Practice'}
                </Text>
              </View>

              <Text style={styles.verifiedEngineText}>
                Verified by Gemini 3.8 Flash •{' '}
                {backendRecord ? `Konteks: ${backendRecord.event_context}` : contextLabel}
              </Text>
            </View>

            {/* Audio & Source Meta Bar */}
            <View style={styles.audioBar}>
              <TouchableOpacity
                style={styles.playButton}
                onPress={togglePlayback}
                activeOpacity={0.85}
              >
                <Ionicons name={isPlaying ? 'pause' : 'play'} size={18} color="#FFFFFF" />
              </TouchableOpacity>

              <View style={styles.audioMeta}>
                <Text style={styles.audioMetaTitle}>
                  {backendRecord
                    ? backendRecord.source_type === 'recording'
                      ? 'Hasil Rekaman Mikrofon'
                      : 'File Audio Terunggah'
                    : 'Practice Audio Recording'}
                </Text>
                <Text style={styles.audioMetaSubtitle}>
                  Durasi: {durationText} • Telemetri Pitch Aktif
                </Text>
              </View>

              <View style={styles.percentilePill}>
                <Text style={styles.percentilePillText}>
                  {backendRecord ? backendRecord.source_type.toUpperCase() : 'EVALUATED'}
                </Text>
              </View>
            </View>
          </View>

          {/* Speaking Pace & Filler Words Summary Cards (Shown ONLY on Evaluation UI) */}
          <View style={styles.hudGrid}>
            <View style={styles.hudCard}>
              <View style={styles.hudCardTop}>
                <Ionicons name="speedometer-outline" size={16} color={Colors.secondary} />
                <Text style={styles.hudCardLabel}>Speaking Pace</Text>
              </View>
              <View style={styles.hudMetricRow}>
                <Text style={styles.hudMetricValue}>{computedMetrics.wpm}</Text>
                <Text style={styles.hudMetricUnit}>wpm</Text>
              </View>
              <Text style={styles.hudStatusText}>
                {computedMetrics.wpmStatus
                  ? computedMetrics.wpmStatus
                  : computedMetrics.wpm === 0
                  ? 'No pace data'
                  : computedMetrics.wpm >= 120 && computedMetrics.wpm <= 150
                  ? 'Optimal cadence'
                  : computedMetrics.wpm < 120
                  ? 'Slightly slow'
                  : 'Slightly fast'}
              </Text>
            </View>

            <View style={styles.hudCard}>
              <View style={styles.hudCardTop}>
                <Ionicons name="pulse" size={16} color={Colors.tertiary} />
                <Text style={styles.hudCardLabel}>Filler Words</Text>
              </View>
              <View style={styles.hudMetricRow}>
                <Text style={[styles.hudMetricValue, { color: Colors.tertiary }]}>
                  {computedMetrics.fillerCount}
                </Text>
                <Text style={[styles.hudMetricUnit, { color: Colors.tertiary }]}>detected</Text>
              </View>
              <Text style={styles.hudStatusText} numberOfLines={2}>
                {computedMetrics.fillerList.length > 0
                  ? computedMetrics.fillerList.join(', ')
                  : 'Zero fillers detected'}
              </Text>
            </View>
          </View>

          {/* BACKEND SECTION: Annotated Pitch Transcript (Upload.py Stage 1) */}
          {backendTranscript ? (
            <View style={styles.card}>
              <View style={styles.cardHeaderTitleRow}>
                <View style={styles.pitchIconBox}>
                  <Ionicons name="pulse" size={16} color={Colors.secondary} />
                </View>
                <Text style={styles.sectionTitle}>Transkrip Verbatim &amp; Pitch Symbols</Text>
              </View>

              <Text style={styles.cardSubtitleNotice}>
                Anotasi nada bicara otomatis dihasilkan oleh Gemini STT:
              </Text>

              {/* Pitch Legend */}
              <View style={styles.pitchLegendRow}>
                <Text style={styles.legendItem}>▲ Naik (`^`)</Text>
                <Text style={styles.legendItem}>▼ Turun (`\`)</Text>
                <Text style={styles.legendItem}>〰 Gemetar (`~`)</Text>
                <Text style={styles.legendItem}>✦ Tegas (`!`)</Text>
              </View>

              {renderAnnotatedTranscript(backendTranscript)}
            </View>
          ) : null}

          {/* BACKEND SECTION: Structured LLM Evaluation & Improvement Suggestions (Upload.py Stage 2) */}
          {backendRecord?.review ? (
            <>
              {/* 1. AI Evaluation Summary & Pacing/Pitch Notes */}
              <View style={styles.card}>
                <View style={styles.cardHeaderTitleRow}>
                  <View style={styles.aiCoachingIconBox}>
                    <Ionicons name="school" size={16} color={Colors.primary} />
                  </View>
                  <Text style={styles.sectionTitle}>Evaluasi AI &amp; Ringkasan</Text>
                  <View style={styles.actionsPill}>
                    <Text style={styles.actionsPillText}>{contextLabel}</Text>
                  </View>
                </View>

                {backendRecord.review.summary ? (
                  <View style={styles.reviewMarkdownBox}>
                    <Text style={styles.reviewMarkdownText}>{backendRecord.review.summary}</Text>
                  </View>
                ) : null}

                {backendRecord.review.pacing_and_pitch_notes ? (
                  <View style={[styles.reviewMarkdownBox, { marginTop: 10, backgroundColor: Colors.surfaceContainerLow }]}>
                    <Text style={[styles.cardSubtitleNotice, { fontWeight: '700', color: Colors.primary, marginBottom: 4 }]}>
                      Catatan Tempo &amp; Intonasi
                    </Text>
                    <Text style={styles.reviewMarkdownText}>
                      {backendRecord.review.pacing_and_pitch_notes}
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* 2. Key Strengths */}
              {backendRecord.review.strengths && backendRecord.review.strengths.length > 0 ? (
                <View style={styles.card}>
                  <View style={styles.cardHeaderTitleRow}>
                    <View style={styles.strengthIconBox}>
                      <Ionicons name="thumbs-up" size={16} color={Colors.secondary} />
                    </View>
                    <Text style={styles.sectionTitle}>Kelebihan Pembicara</Text>
                  </View>
                  <View style={styles.strengthsList}>
                    {backendRecord.review.strengths.map((item, idx) => (
                      <View key={idx} style={styles.strengthItem}>
                        <Ionicons
                          name="checkmark-circle"
                          size={18}
                          color={Colors.secondary}
                          style={{ marginTop: 1 }}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.strengthItemTitle}>{item}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* 3. LLM Improvement Suggestions */}
              {backendRecord.review.areas_to_improve &&
              backendRecord.review.areas_to_improve.length > 0 ? (
                <View style={styles.card}>
                  <View style={styles.cardHeaderTitleRow}>
                    <View style={styles.aiCoachingIconBox}>
                      <Ionicons name="sparkles" size={16} color={Colors.primary} />
                    </View>
                    <Text style={styles.sectionTitle}>Saran Perbaikan (LLM)</Text>
                    <View style={styles.actionsPill}>
                      <Text style={styles.actionsPillText}>
                        {backendRecord.review.areas_to_improve.length} Saran
                      </Text>
                    </View>
                  </View>

                  <View style={styles.suggestionsList}>
                    {backendRecord.review.areas_to_improve.map((suggestion, idx) => (
                      <View
                        key={idx}
                        style={[styles.suggestionItem, { borderLeftColor: Colors.primary }]}
                      >
                        <View style={styles.suggestionCategoryRow}>
                          <Ionicons name="bulb-outline" size={14} color={Colors.primary} />
                          <Text style={[styles.suggestionCategoryText, { color: Colors.primary }]}>
                            SARAN #{idx + 1}
                          </Text>
                        </View>
                        <Text style={[styles.suggestionDesc, { marginTop: 0, color: Colors.onSurface, fontSize: 12 }]}>
                          {suggestion}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* 4. Key Objectives Checklist Evaluation */}
              {backendRecord.review.objectives_evaluation &&
              backendRecord.review.objectives_evaluation.length > 0 ? (
                <View style={styles.card}>
                  <View style={styles.cardHeaderTitleRow}>
                    <Ionicons name="checkbox-outline" size={18} color={Colors.primary} />
                    <Text style={styles.sectionTitle}>Evaluasi Key Objectives</Text>
                  </View>

                  <View style={styles.strengthsList}>
                    {backendRecord.review.objectives_evaluation.map((obj, idx) => (
                      <View key={idx} style={styles.strengthItem}>
                        <Ionicons
                          name={obj.achieved ? 'checkmark-circle' : 'close-circle'}
                          size={18}
                          color={obj.achieved ? Colors.secondary : Colors.error}
                          style={{ marginTop: 1 }}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.strengthItemTitle}>{obj.objective}</Text>
                          {obj.feedback ? (
                            <Text style={styles.strengthItemDesc}>{obj.feedback}</Text>
                          ) : null}
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </>
          ) : backendRecord?.speech_review ? (
            /* Legacy plain-text AI Speech Review fallback */
            <View style={styles.card}>
              <View style={styles.cardHeaderTitleRow}>
                <View style={styles.aiCoachingIconBox}>
                  <Ionicons name="school" size={16} color={Colors.primary} />
                </View>
                <Text style={styles.sectionTitle}>Evaluasi Public Speaking Gemini</Text>
                <View style={styles.actionsPill}>
                  <Text style={styles.actionsPillText}>{contextLabel}</Text>
                </View>
              </View>

              <View style={styles.reviewMarkdownBox}>
                <Text style={styles.reviewMarkdownText}>{backendRecord.speech_review}</Text>
              </View>
            </View>
          ) : null}

          {/* LOCAL TELEMETRY SECTION (if local speech loaded) */}
          {localSpeech && !backendRecord ? (
            <>
              {/* Telemetry Breakdown (4 Dimensions) */}
              <View style={styles.breakdownCard}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionTitle}>Telemetry Breakdown</Text>
                  <Text style={styles.sectionSubtitle}>4 Dimensions</Text>
                </View>

                {/* Dimension 1: Main Point Clarity */}
                <View style={styles.metricRow}>
                  <View style={styles.metricLabelRow}>
                    <View style={styles.metricTitleGroup}>
                      <Ionicons name="bulb-outline" size={16} color={Colors.secondary} />
                      <Text style={styles.metricLabelText}>Main Point Clarity</Text>
                    </View>
                    <Text style={styles.metricScoreText}>
                      {localSpeech.telemetryBreakdown.mainPointClarity.score}
                      <Text style={styles.metricMaxScore}>/100</Text>
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${localSpeech.telemetryBreakdown.mainPointClarity.score}%`,
                          backgroundColor: Colors.secondary,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.metricComment}>
                    {localSpeech.telemetryBreakdown.mainPointClarity.comment}
                  </Text>
                </View>

                {/* Dimension 2: Structure & Flow */}
                <View style={styles.metricRow}>
                  <View style={styles.metricLabelRow}>
                    <View style={styles.metricTitleGroup}>
                      <Ionicons name="git-network-outline" size={16} color={Colors.primary} />
                      <Text style={styles.metricLabelText}>Structure &amp; Flow</Text>
                    </View>
                    <Text style={styles.metricScoreText}>
                      {localSpeech.telemetryBreakdown.structureAndFlow.score}
                      <Text style={styles.metricMaxScore}>/100</Text>
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${localSpeech.telemetryBreakdown.structureAndFlow.score}%`,
                          backgroundColor: Colors.primary,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.metricComment}>
                    {localSpeech.telemetryBreakdown.structureAndFlow.comment}
                  </Text>
                </View>

                {/* Dimension 3: Pacing & Tone */}
                <View style={styles.metricRow}>
                  <View style={styles.metricLabelRow}>
                    <View style={styles.metricTitleGroup}>
                      <Ionicons name="speedometer-outline" size={16} color={Colors.secondary} />
                      <Text style={styles.metricLabelText}>Pacing &amp; Tone</Text>
                    </View>
                    <Text style={styles.metricScoreText}>
                      {localSpeech.telemetryBreakdown.pacingAndTone.score}
                      <Text style={styles.metricMaxScore}>/100</Text>
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${localSpeech.telemetryBreakdown.pacingAndTone.score}%`,
                          backgroundColor: Colors.secondary,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.metricComment}>
                    {localSpeech.telemetryBreakdown.pacingAndTone.comment}
                  </Text>
                </View>

                {/* Dimension 4: Vocabulary & Fillers */}
                <View style={styles.metricRow}>
                  <View style={styles.metricLabelRow}>
                    <View style={styles.metricTitleGroup}>
                      <Ionicons name="chatbubble-ellipses-outline" size={16} color={Colors.tertiary} />
                      <Text style={styles.metricLabelText}>Vocabulary &amp; Filler Words</Text>
                    </View>
                    <Text style={styles.metricScoreText}>
                      {localSpeech.telemetryBreakdown.vocabularyAndFillers.score}
                      <Text style={styles.metricMaxScore}>/100</Text>
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${localSpeech.telemetryBreakdown.vocabularyAndFillers.score}%`,
                          backgroundColor: Colors.tertiary,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.metricComment}>
                    {localSpeech.telemetryBreakdown.vocabularyAndFillers.comment}
                  </Text>
                </View>
              </View>

              {/* Key Strengths Section */}
              <View style={styles.card}>
                <View style={styles.cardHeaderTitleRow}>
                  <View style={styles.strengthIconBox}>
                    <Ionicons name="thumbs-up" size={16} color={Colors.secondary} />
                  </View>
                  <Text style={styles.sectionTitle}>Key Strengths</Text>
                </View>

                <View style={styles.strengthsList}>
                  {localSpeech.keyStrengths.map((ks, idx) => (
                    <View key={idx} style={styles.strengthItem}>
                      <Ionicons
                        name="checkmark-circle"
                        size={18}
                        color={Colors.secondary}
                        style={{ marginTop: 2 }}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.strengthItemTitle}>{ks.title}</Text>
                        <Text style={styles.strengthItemDesc}>{ks.description}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              </View>

              {/* Gemini AI Coaching Suggestions */}
              <View style={styles.card}>
                <View style={styles.cardHeaderTitleRow}>
                  <View style={styles.aiCoachingIconBox}>
                    <Ionicons name="school" size={16} color={Colors.primary} />
                  </View>
                  <Text style={styles.sectionTitle}>Gemini AI Coaching</Text>
                  <View style={styles.actionsPill}>
                    <Text style={styles.actionsPillText}>{localSpeech.aiSuggestions.length} Actions</Text>
                  </View>
                </View>

                <View style={styles.suggestionsList}>
                  {localSpeech.aiSuggestions.map((sug, idx) => {
                    const isFluency = sug.type === 'fluency';
                    const borderColor = isFluency ? Colors.tertiaryContainer : Colors.primary;
                    return (
                      <View
                        key={idx}
                        style={[styles.suggestionItem, { borderLeftColor: borderColor }]}
                      >
                        <View style={styles.suggestionCategoryRow}>
                          <Ionicons
                            name={isFluency ? 'pause-circle' : 'trending-up'}
                            size={15}
                            color={isFluency ? Colors.tertiary : Colors.primary}
                          />
                          <Text
                            style={[
                              styles.suggestionCategoryText,
                              { color: isFluency ? Colors.tertiary : Colors.primary },
                            ]}
                          >
                            {sug.category}
                          </Text>
                        </View>

                        <Text style={styles.suggestionTitle}>{sug.title}</Text>
                        <Text style={styles.suggestionDesc}>{sug.description}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            </>
          ) : null}

          {/* CTAs */}
          <View style={styles.ctaRow}>
            <TouchableOpacity style={styles.reRecordBtn} onPress={handleReRecord} activeOpacity={0.85}>
              <Ionicons name="mic" size={18} color="#FFFFFF" />
              <Text style={styles.reRecordBtnText}>Latihan Baru</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.shareBtn} onPress={handleShare} activeOpacity={0.85}>
              <Ionicons name="share-social-outline" size={18} color={Colors.primary} />
              <Text style={styles.shareBtnText}>Share</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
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
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: Colors.onSurfaceVariant,
    fontWeight: '500',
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
    marginHorizontal: 10,
  },
  scenarioDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.secondary,
  },
  headerScenarioText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.onSurfaceVariant,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.onSurface,
  },
  geminiBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceContainer,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  geminiBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 40,
  },
  heroScoreCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 14,
    elevation: 3,
    marginBottom: 16,
    position: 'relative',
    overflow: 'hidden',
  },
  glowSecondary: {
    position: 'absolute',
    top: -30,
    right: -30,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: Colors.secondaryFixed,
    opacity: 0.35,
  },
  glowPrimary: {
    position: 'absolute',
    bottom: -30,
    left: -30,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: Colors.primaryFixed,
    opacity: 0.3,
  },
  heroScoreCenter: {
    alignItems: 'center',
    marginBottom: 14,
  },
  gaugeWrapper: {
    marginVertical: 4,
  },
  classificationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.primaryFixed,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 9999,
    marginTop: 8,
  },
  classificationText: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.onPrimaryFixed,
  },
  verifiedEngineText: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    marginTop: 6,
    fontWeight: '500',
  },
  audioBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: Colors.surfaceContainerLow,
    gap: 10,
  },
  playButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioMeta: {
    flex: 1,
  },
  audioMetaTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  audioMetaSubtitle: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    marginTop: 1,
  },
  percentilePill: {
    backgroundColor: Colors.secondaryFixed,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
  },
  percentilePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.onSecondaryFixedVariant,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginBottom: 16,
  },
  cardHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  cardSubtitleNotice: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    marginBottom: 10,
  },
  pitchIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: Colors.secondaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pitchLegendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  legendItem: {
    fontSize: 10,
    fontWeight: '600',
    color: Colors.onSurfaceVariant,
    backgroundColor: Colors.surfaceContainerLow,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  annotatedBox: {
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  annotatedProse: {
    fontSize: 13,
    color: Colors.onSurface,
    lineHeight: 22,
  },
  pitchBadgeUp: {
    color: Colors.secondary,
    fontWeight: '700',
    backgroundColor: Colors.secondaryFixed,
    fontSize: 11,
  },
  pitchBadgeDown: {
    color: Colors.primary,
    fontWeight: '700',
    backgroundColor: Colors.primaryFixed,
    fontSize: 11,
  },
  pitchBadgeWaver: {
    color: Colors.tertiary,
    fontWeight: '700',
    backgroundColor: Colors.tertiaryFixed,
    fontSize: 11,
  },
  pitchBadgeFlat: {
    color: Colors.outline,
    fontWeight: '700',
    backgroundColor: Colors.surfaceContainer,
    fontSize: 11,
  },
  pitchBadgeStress: {
    color: Colors.primary,
    fontWeight: '800',
    backgroundColor: Colors.primaryFixedDim,
    fontSize: 11,
  },
  pitchBadgeQuestion: {
    color: Colors.onSecondaryContainer,
    fontWeight: '700',
    backgroundColor: Colors.secondaryContainer,
    fontSize: 11,
  },
  aiCoachingIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: Colors.primaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsPill: {
    marginLeft: 'auto',
    backgroundColor: Colors.surfaceContainer,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 9999,
  },
  actionsPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  reviewMarkdownBox: {
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginTop: 6,
  },
  reviewMarkdownText: {
    fontSize: 13,
    color: Colors.onSurface,
    lineHeight: 20,
  },
  breakdownCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginBottom: 16,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionSubtitle: {
    fontSize: 11,
    color: Colors.outline,
    fontWeight: '600',
  },
  metricRow: {
    marginBottom: 14,
  },
  metricLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  metricTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metricLabelText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.onSurface,
  },
  metricScoreText: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.primary,
  },
  metricMaxScore: {
    fontSize: 11,
    fontWeight: '500',
    color: Colors.onSurfaceVariant,
  },
  progressTrack: {
    height: 7,
    backgroundColor: Colors.surfaceContainerHigh,
    borderRadius: 9999,
    overflow: 'hidden',
    marginVertical: 4,
  },
  progressFill: {
    height: '100%',
    borderRadius: 9999,
  },
  metricComment: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    marginTop: 2,
  },
  strengthIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: Colors.secondaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  strengthsList: {
    gap: 10,
  },
  strengthItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: Colors.surfaceContainerLow,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  strengthItemTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  strengthItemDesc: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    lineHeight: 16,
    marginTop: 2,
  },
  suggestionsList: {
    gap: 12,
  },
  suggestionItem: {
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: 10,
    borderLeftWidth: 4,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    padding: 12,
  },
  suggestionCategoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  suggestionCategoryText: {
    fontSize: 11,
    fontWeight: '700',
  },
  suggestionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.onSurface,
    lineHeight: 18,
  },
  suggestionDesc: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    lineHeight: 17,
    marginTop: 4,
  },
  ctaRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  reRecordBtn: {
    flex: 2,
    height: 48,
    borderRadius: 10,
    backgroundColor: Colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 3,
  },
  reRecordBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  shareBtn: {
    flex: 1,
    height: 48,
    borderRadius: 10,
    backgroundColor: Colors.primaryFixed,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  shareBtnText: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  hudGrid: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  hudCard: {
    flex: 1,
    backgroundColor: Colors.surfaceContainerLowest,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  hudCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  hudCardLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.onSurfaceVariant,
  },
  hudMetricRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginBottom: 4,
  },
  hudMetricValue: {
    fontSize: 26,
    fontWeight: '800',
    color: Colors.secondary,
  },
  hudMetricUnit: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.onSurfaceVariant,
  },
  hudStatusText: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
  },
});
