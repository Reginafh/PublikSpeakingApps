import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BottomNavBar } from '../components/BottomNavBar';
import { ScoreGauge } from '../components/ScoreGauge';
import { Colors } from '../constants/designSystem';
import {
  ApiService,
  AuthSession,
  AuthStorage,
  LocalHistoryItem,
  LocalHistoryStorage,
  StoreInfoResponse,
  StorePackage,
} from '../services/api';
import { SpeechEvaluation, SpeechStorage, UserProfile } from '../services/speechStorage';

export default function HomeScreen() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [speeches, setSpeeches] = useState<SpeechEvaluation[]>([]);
  const [localHistory, setLocalHistory] = useState<LocalHistoryItem[]>([]);
  const [tokenCount, setTokenCount] = useState<number>(5);
  const [storeInfo, setStoreInfo] = useState<StoreInfoResponse | null>(null);
  const [isStoreOpen, setIsStoreOpen] = useState(false);
  const [isBuying, setIsBuying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedScenario, setSelectedScenario] = useState('Elevator Pitch');
  const [selectedContext, setSelectedContext] = useState<'formal' | 'business' | 'non_formal' | 'keynote'>('business');

  const loadData = useCallback(async () => {
    // 1. Load auth session first so storage is scoped to the active account
    const currentSession = await AuthStorage.getSession();
    setSession(currentSession);
    const uid = currentSession?.userId;

    // 2. Load per-user local profile, speeches & history
    const prof = await SpeechStorage.getProfile(uid);
    const localList = await SpeechStorage.getSpeeches(uid);
    setProfile(prof);
    setSpeeches(localList);

    if (uid) {
      const savedHistory = await LocalHistoryStorage.getHistory(uid);
      setLocalHistory(savedHistory);

      // 3. Query Home.py backend for token balance & sync any new reviews into user's local storage
      try {
        const summary = await ApiService.getHomeSummary(uid);
        if (summary.tokens !== undefined) {
          setTokenCount(summary.tokens);
        }

        try {
          const allHist = await ApiService.getAllHistory(uid);
          if (Array.isArray(allHist.data)) {
            const merged = await LocalHistoryStorage.syncBackendHistory(uid, allHist.data);
            setLocalHistory(merged);
          }
        } catch {
          if (Array.isArray(summary.recent_history)) {
            const merged = await LocalHistoryStorage.syncBackendHistory(uid, summary.recent_history);
            setLocalHistory(merged);
          }
        }

        // Preload store info for token purchases
        const sInfo = await ApiService.getStoreInfo(uid);
        setStoreInfo(sInfo);
      } catch (err: any) {
        console.warn('Backend home summary warning (offline or fallback):', err.message);
      }
    } else {
      setLocalHistory([]);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const handleStartPractice = () => {
    router.push({
      pathname: '/recording',
      params: {
        scenario: selectedScenario,
        context: selectedContext,
        mode: 'record',
      },
    });
  };

  const handlePickAndUploadFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        copyToCacheDirectory: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        router.push({
          pathname: '/recording',
          params: {
            scenario: selectedScenario,
            context: selectedContext,
            mode: 'upload',
            pickedUri: asset.uri,
            pickedName: asset.name,
            pickedMime: asset.mimeType || 'audio/m4a',
          },
        });
      }
    } catch (err: any) {
      Alert.alert('File Picker Error', err.message);
    }
  };

  const handleViewSpeech = (id: string) => {
    router.push({
      pathname: '/evaluation',
      params: { id },
    });
  };

  const handleViewHistoryItem = (historyId: string) => {
    router.push({
      pathname: '/evaluation',
      params: { historyId },
    });
  };

  const handleDeleteHistoryItem = (historyId: string, label: string) => {
    Alert.alert(
      'Hapus Riwayat?',
      `Apakah kamu yakin ingin menghapus "${label}" dari riwayat lokalmu?`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            if (!session?.userId) return;
            const updated = await LocalHistoryStorage.deleteHistoryItem(session.userId, historyId);
            setLocalHistory(updated);
          },
        },
      ]
    );
  };

  const handleDeleteSpeechItem = (id: string, label: string) => {
    Alert.alert(
      'Hapus Riwayat?',
      `Apakah kamu yakin ingin menghapus "${label}" dari riwayat lokalmu?`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            await SpeechStorage.deleteSpeech(id, session?.userId);
            const updated = await SpeechStorage.getSpeeches(session?.userId);
            setSpeeches(updated);
          },
        },
      ]
    );
  };

  const handleBuyTokenPackage = async (pkg: StorePackage) => {
    if (!session?.userId) {
      return Alert.alert('Login Diperlukan', 'Silakan login terlebih dahulu untuk membeli token.');
    }

    setIsBuying(true);
    try {
      const res = await ApiService.buyToken(session.userId, pkg.package_id);
      setTokenCount(res.new_token_balance);
      Alert.alert('Pembelian Berhasil! 🎉', res.message);
      setIsStoreOpen(false);
    } catch (error: any) {
      Alert.alert('Pembelian Gagal', error.message);
    } finally {
      setIsBuying(false);
    }
  };

  const scenarios = [
    { id: 'Elevator Pitch', label: 'Elevator Pitch', context: 'business' as const, icon: 'rocket-outline' },
    { id: 'Job Interview', label: 'Job Interview', context: 'formal' as const, icon: 'briefcase-outline' },
    { id: 'Storytelling', label: 'Storytelling', context: 'non_formal' as const, icon: 'book-outline' },
    { id: 'Executive Update', label: 'Executive Pitch', context: 'keynote' as const, icon: 'stats-chart-outline' },
  ];

  // Compute real per-account metrics from user's history
  const extractedHistoryScores = localHistory
    .map((h) => {
      if (typeof h.review?.overall_score === 'number') {
        return Math.min(100, Math.max(0, h.review.overall_score));
      }
      const m = (h.speech_review || '').match(/(?:Skor|Score|Nilai)[^\d]*(\d{1,3})/i);
      return m ? Math.min(100, Math.max(0, parseInt(m[1], 10))) : null;
    })
    .filter((s): s is number => s !== null);

  const allScores = [
    ...extractedHistoryScores,
    ...speeches.map((s) => s.overallScore),
  ];

  const overallScore =
    allScores.length > 0
      ? Math.round(allScores.reduce((a, b) => a + b, 0) / allScores.length)
      : 0;

  const totalSessionsCount = localHistory.length + speeches.length;

  const avgPace = (() => {
    if (localHistory.length > 0) {
      const paces = localHistory
        .map((h) => {
          if (typeof h.wpm === 'number' && h.wpm > 0) return h.wpm;
          if (typeof h.review?.wpm === 'number' && h.review.wpm > 0) return h.review.wpm;
          const words = (h.transcript || h.annotated_transcript || '')
            .replace(/[\^\\~\-!?]/g, '')
            .trim()
            .split(/\s+/)
            .filter(Boolean).length;
          const mins = Math.max((h.duration_seconds || 60) / 60, 0.1);
          return words > 0 ? Math.round(words / mins) : 0;
        })
        .filter((w) => w > 0);
      if (paces.length > 0) {
        return Math.round(paces.reduce((a, b) => a + b, 0) / paces.length);
      }
    }
    if (speeches.length > 0) {
      return Math.round(speeches.reduce((a, b) => a + b.wpm, 0) / speeches.length);
    }
    return 0;
  })();

  const userName = (
    session?.name ||
    profile?.name ||
    (session?.email ? session.email.split('@')[0] : 'Speaker')
  ).split(' ')[0];

  const formatSecondsToClock = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${h}j ${m}m`;
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />
          }
        >
          {/* Top App Bar */}
          <View style={styles.topBar}>
            <View style={styles.userSection}>
              <View style={styles.avatarCircle}>
                <Text style={styles.avatarText}>{userName.charAt(0).toUpperCase()}</Text>
              </View>
              <View>
                <Text style={styles.logoTitle}>SpeakUp</Text>
                <Text style={styles.greetingText}>Hi, {userName}! 👋</Text>
              </View>
            </View>

            <View style={styles.topRight}>
              {/* Token Pill Badge from Home.py */}
              <TouchableOpacity
                style={styles.tokenBadge}
                onPress={() => setIsStoreOpen(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.tokenEmoji}>🪙</Text>
                <Text style={styles.tokenText}>{tokenCount} Token</Text>
                <Ionicons name="add-circle" size={14} color={Colors.primary} style={{ marginLeft: 2 }} />
              </TouchableOpacity>

              {/* Session Count Badge */}
              <View style={styles.streakBadge}>
                <Text style={styles.streakEmoji}>🎙️</Text>
                <Text style={styles.streakText}>{totalSessionsCount} Sesi</Text>
              </View>

              {/* Settings Button */}
              <TouchableOpacity
                style={styles.settingsButton}
                onPress={() => router.push('/settings')}
              >
                <Ionicons name="settings-outline" size={20} color={Colors.onSurfaceVariant} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Overall Fluency Banner Card */}
          <View style={styles.fluencyCard}>
            <View style={styles.fluencyTopRow}>
              <View style={styles.fluencyLeft}>
                <View style={styles.geminiBadge}>
                  <Ionicons name="sparkles" size={12} color={Colors.secondary} />
                  <Text style={styles.geminiBadgeText}>Gemini 3.8 Evaluated</Text>
                </View>

                <Text style={styles.fluencyTitle}>Overall Fluency Score</Text>
                <Text style={styles.fluencySubtitle}>
                  {totalSessionsCount > 0
                    ? `Berdasarkan ${totalSessionsCount} sesi latihan`
                    : 'Belum ada sesi latihan'}
                </Text>

                <View style={styles.trendRow}>
                  <Ionicons name="analytics-outline" size={16} color={Colors.secondary} />
                  <Text style={styles.trendText}>
                    {totalSessionsCount > 0
                      ? overallScore >= 80
                        ? 'Performa sangat baik!'
                        : 'Terus tingkatkan latihanmu'
                      : 'Rekam atau unggah audio untuk mulai'}
                  </Text>
                </View>
              </View>

              {/* Radial Progress Gauge */}
              <View style={styles.gaugeWrapper}>
                <ScoreGauge score={overallScore} size={88} strokeWidth={8} />
              </View>
            </View>

            {/* Telemetry Breakdown Bar */}
            <View style={styles.telemetryBar}>
              <View style={styles.telemetryCol}>
                <Text style={styles.telemetryLabel}>Avg Pace</Text>
                <Text style={[styles.telemetryValue, { color: Colors.primary }]}>
                  {avgPace > 0 ? `${avgPace} wpm` : '-- wpm'}
                </Text>
              </View>
              <View style={styles.telemetryDivider} />
              <View style={styles.telemetryCol}>
                <Text style={styles.telemetryLabel}>Total Sesi</Text>
                <Text style={[styles.telemetryValue, { color: Colors.secondary }]}>
                  {totalSessionsCount}
                </Text>
              </View>
              <View style={styles.telemetryDivider} />
              <View style={styles.telemetryCol}>
                <Text style={styles.telemetryLabel}>Avg Score</Text>
                <Text style={[styles.telemetryValue, { color: Colors.primary }]}>
                  {overallScore > 0 ? `${overallScore}/100` : '--'}
                </Text>
              </View>
            </View>
          </View>

          {/* Start Speaking Practice Quick-Action Card */}
          <View style={styles.practiceCard}>
            <View style={styles.practiceHeader}>
              <View>
                <View style={styles.liveTelemetryBadge}>
                  <View style={styles.liveDot} />
                  <Text style={styles.liveTelemetryText}>Live AI Telemetry Ready</Text>
                </View>
                <Text style={styles.practiceTitle}>Start Speaking Practice</Text>
                <Text style={styles.practiceSubtitle}>
                  Real-time pitch telemetry, cadence &amp; Gemini feedback
                </Text>
              </View>

              <TouchableOpacity
                style={styles.micCircleButton}
                onPress={handleStartPractice}
                activeOpacity={0.85}
              >
                <Ionicons name="mic" size={24} color={Colors.primary} />
              </TouchableOpacity>
            </View>

            {/* Scenario Pills */}
            <View style={styles.scenarioSection}>
              <Text style={styles.scenarioLabel}>Select Target Context:</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.scenariosScroll}
              >
                {scenarios.map((sc) => {
                  const isSelected = selectedScenario === sc.id;
                  return (
                    <TouchableOpacity
                      key={sc.id}
                      style={[
                        styles.scenarioPill,
                        isSelected ? styles.scenarioPillSelected : styles.scenarioPillUnselected,
                      ]}
                      onPress={() => {
                        setSelectedScenario(sc.id);
                        setSelectedContext(sc.context);
                      }}
                      activeOpacity={0.8}
                    >
                      <Ionicons
                        name={sc.icon as any}
                        size={15}
                        color={isSelected ? Colors.primary : '#FFFFFF'}
                      />
                      <Text
                        style={[
                          styles.scenarioPillText,
                          { color: isSelected ? Colors.primary : '#FFFFFF' },
                        ]}
                      >
                        {sc.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Direct Dual Action Buttons: Record or Upload File */}
            <View style={styles.dualActionRow}>
              <TouchableOpacity
                style={styles.actionBtnPrimary}
                onPress={handleStartPractice}
                activeOpacity={0.85}
              >
                <Ionicons name="mic" size={16} color={Colors.primary} />
                <Text style={styles.actionBtnPrimaryText}>Rekam Langsung</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.actionBtnSecondary}
                onPress={handlePickAndUploadFile}
                activeOpacity={0.85}
              >
                <Ionicons name="cloud-upload-outline" size={16} color="#FFFFFF" />
                <Text style={styles.actionBtnSecondaryText}>Unggah File Audio</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Daily Gemini Tip Card */}
          <View style={styles.tipCard}>
            <View style={styles.tipHeader}>
              <View style={styles.tipIconSquare}>
                <Ionicons name="bulb-outline" size={18} color={Colors.primary} />
              </View>
              <View>
                <Text style={styles.tipTitle}>Daily Gemini Tip</Text>
                <Text style={styles.tipSubtitle}>Filler Word Reduction</Text>
              </View>
            </View>
            <Text style={styles.tipBody}>
              &quot;When you feel the impulse to say{' '}
              <Text style={styles.highlightPill}>&apos;um&apos;</Text> or{' '}
              <Text style={styles.highlightPill}>&apos;like&apos;</Text>, ground your breath and pause for 1 second. Silence conveys confidence, not hesitation.&quot;
            </Text>
          </View>

          {/* Recent Speeches Section (Stored locally per user) */}
          <View style={styles.speechesSection}>
            <View style={styles.speechesHeader}>
              <Text style={styles.sectionTitle}>Recent Speeches &amp; AI Reviews</Text>
              <Text style={styles.speechesCount}>
                {totalSessionsCount} Sesi
              </Text>
            </View>

            {/* Local per-user history items */}
            {localHistory.length > 0 ? (
              localHistory.map((item) => {
                const durationText = `${Math.floor(item.duration_seconds / 60)}m ${Math.round(item.duration_seconds % 60)}s`;
                return (
                  <View key={item.history_id} style={styles.speechItem}>
                    <TouchableOpacity
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                      onPress={() => handleViewHistoryItem(item.history_id)}
                      activeOpacity={0.85}
                    >
                      <View style={styles.speechIconBox}>
                        <MaterialCommunityIcons
                          name={item.source_type === 'recording' ? 'microphone' : 'file-music-outline'}
                          size={22}
                          color={Colors.primary}
                        />
                      </View>

                      <View style={styles.speechDetails}>
                        <Text style={styles.speechTitle} numberOfLines={1}>
                          {item.file_name || item.filename || 'Speech Evaluation'}
                        </Text>
                        <Text style={styles.speechMeta}>
                          Konteks: {(item.event_context || 'umum').toUpperCase()} • {durationText}
                        </Text>
                      </View>

                      <View style={styles.speechScoreCol}>
                        <View style={styles.scorePill}>
                          <Ionicons name="sparkles" size={11} color="#004D40" />
                          <Text style={styles.scorePillText}>
                            {typeof item.review?.overall_score === 'number'
                              ? `${item.review.overall_score}/100`
                              : 'AI Reviewed'}
                          </Text>
                        </View>
                        <Text style={styles.gradeSubtitle}>
                          {item.source_type === 'recording' ? 'Live Mic' : 'Upload File'}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={{ padding: 8, marginLeft: 4 }}
                      onPress={() =>
                        handleDeleteHistoryItem(
                          item.history_id,
                          item.file_name || item.filename || 'Speech Evaluation'
                        )
                      }
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="trash-outline" size={18} color={Colors.error} />
                    </TouchableOpacity>
                  </View>
                );
              })
            ) : speeches.length > 0 ? (
              speeches.map((item) => (
                <View key={item.id} style={styles.speechItem}>
                  <TouchableOpacity
                    style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                    onPress={() => handleViewSpeech(item.id)}
                    activeOpacity={0.85}
                  >
                    <View style={styles.speechIconBox}>
                      <MaterialCommunityIcons
                        name="waveform"
                        size={22}
                        color={Colors.primary}
                      />
                    </View>

                    <View style={styles.speechDetails}>
                      <Text style={styles.speechTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.speechMeta}>
                        {item.date} • {item.durationDisplay}
                      </Text>
                    </View>

                    <View style={styles.speechScoreCol}>
                      <View style={styles.scorePill}>
                        <Ionicons name="star" size={11} color="#004D40" />
                        <Text style={styles.scorePillText}>{item.overallScore}/100</Text>
                      </View>
                      <Text style={styles.gradeSubtitle}>
                        {item.fillerWordsCount === 0
                          ? 'Zero Fillers'
                          : `${item.fillerWordsCount} Fillers`}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={{ padding: 8, marginLeft: 4 }}
                    onPress={() => handleDeleteSpeechItem(item.id, item.title)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="trash-outline" size={18} color={Colors.error} />
                  </TouchableOpacity>
                </View>
              ))
            ) : (
              <View style={styles.emptyContainer}>
                <Ionicons name="mic-outline" size={36} color={Colors.outline} />
                <Text style={styles.emptyTitle}>Belum Ada Riwayat Latihan</Text>
                <Text style={styles.emptySubtitle}>
                  Mulai latihan berbicara atau unggah rekaman audio kamu untuk mendapatkan analisis intonasi dari Gemini.
                </Text>
                <TouchableOpacity
                  style={styles.emptyButton}
                  onPress={handleStartPractice}
                >
                  <Text style={styles.emptyButtonText}>Mulai Latihan Pertama</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>

        {/* Token Store Modal (Home.py /api/store/info & /api/store/buy) */}
        <Modal visible={isStoreOpen} transparent animationType="slide">
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <View style={styles.tokenTitleRow}>
                  <Text style={{ fontSize: 24 }}>🪙</Text>
                  <Text style={styles.modalTitle}>Toko Token SpeakUp</Text>
                </View>
                <TouchableOpacity
                  style={styles.closeBtn}
                  onPress={() => setIsStoreOpen(false)}
                >
                  <Ionicons name="close" size={20} color={Colors.onSurface} />
                </TouchableOpacity>
              </View>

              <View style={styles.balanceCard}>
                <Text style={styles.balanceLabel}>Sisa Token Kamu</Text>
                <Text style={styles.balanceValue}>{tokenCount} Token</Text>
                <Text style={styles.refreshRuleText}>
                  Setiap ulasan AI memakai 1 token. Jika token &lt; 5, otomatis di-reset ke 5 setiap jam 00:00.
                </Text>
                {storeInfo?.seconds_until_refresh ? (
                  <View style={styles.countdownBadge}>
                    <Ionicons name="time-outline" size={13} color={Colors.primary} />
                    <Text style={styles.countdownBadgeText}>
                      Reset harian dalam: {formatSecondsToClock(storeInfo.seconds_until_refresh)}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text style={styles.packagesTitle}>Pilih Paket Tambahan</Text>

              <View style={styles.packagesList}>
                {(storeInfo?.packages || [
                  { package_id: 'pkg_10', tokens: 10, price_idr: 15000 },
                  { package_id: 'pkg_50', tokens: 50, price_idr: 65000 },
                  { package_id: 'pkg_100', tokens: 100, price_idr: 120000 },
                ]).map((pkg) => (
                  <View key={pkg.package_id} style={styles.packageCard}>
                    <View style={styles.packageLeft}>
                      <Text style={styles.packageTokens}>+{pkg.tokens} Token</Text>
                      <Text style={styles.packagePrice}>
                        Rp {pkg.price_idr.toLocaleString('id-ID')}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.buyBtn}
                      onPress={() => handleBuyTokenPackage(pkg)}
                      disabled={isBuying}
                    >
                      {isBuying ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.buyBtnText}>Beli</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </Modal>

        {/* Fixed Bottom Navigation Bar */}
        <BottomNavBar />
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
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 96,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  userSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: Colors.primaryContainer,
  },
  avatarText: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.primary,
  },
  logoTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.primary,
    letterSpacing: -0.5,
  },
  greetingText: {
    fontSize: 13,
    color: Colors.onSurfaceVariant,
    fontWeight: '500',
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tokenBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceContainer,
    borderWidth: 1,
    borderColor: Colors.primaryFixed,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 9999,
    gap: 4,
  },
  tokenEmoji: {
    fontSize: 12,
  },
  tokenText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  streakBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.tertiaryFixed,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 9999,
    gap: 3,
  },
  streakEmoji: {
    fontSize: 12,
  },
  streakText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.onTertiaryFixed,
  },
  settingsButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Colors.surfaceContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fluencyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
    marginBottom: 16,
  },
  fluencyTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fluencyLeft: {
    flex: 1,
  },
  geminiBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.secondaryFixed,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
    alignSelf: 'flex-start',
    gap: 4,
    marginBottom: 6,
  },
  geminiBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.onSecondaryContainer,
  },
  fluencyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  fluencySubtitle: {
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    marginTop: 2,
  },
  trendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 6,
  },
  trendText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.secondary,
  },
  gaugeWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },
  telemetryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.surfaceContainerLow,
  },
  telemetryCol: {
    flex: 1,
    alignItems: 'center',
  },
  telemetryLabel: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    fontWeight: '500',
    marginBottom: 2,
  },
  telemetryValue: {
    fontSize: 15,
    fontWeight: '700',
  },
  telemetryDivider: {
    width: 1,
    height: 24,
    backgroundColor: Colors.surfaceContainer,
  },
  practiceCard: {
    backgroundColor: Colors.primaryContainer,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 4,
  },
  practiceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  liveTelemetryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
    alignSelf: 'flex-start',
    gap: 6,
    marginBottom: 6,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.secondaryFixed,
  },
  liveTelemetryText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  practiceTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  practiceSubtitle: {
    fontSize: 12,
    color: Colors.onPrimaryContainer,
    marginTop: 2,
  },
  micCircleButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 3,
  },
  scenarioSection: {
    marginTop: 14,
  },
  scenarioLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.onPrimaryContainer,
    marginBottom: 8,
  },
  scenariosScroll: {
    gap: 8,
  },
  scenarioPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9999,
  },
  scenarioPillSelected: {
    backgroundColor: '#FFFFFF',
  },
  scenarioPillUnselected: {
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  scenarioPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  dualActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  actionBtnPrimary: {
    flex: 1,
    height: 42,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  actionBtnPrimaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  actionBtnSecondary: {
    flex: 1,
    height: 42,
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  actionBtnSecondaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tipCard: {
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginBottom: 18,
  },
  tipHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  tipIconSquare: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: Colors.primaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  tipSubtitle: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
  },
  tipBody: {
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    lineHeight: 18,
  },
  highlightPill: {
    backgroundColor: Colors.tertiaryFixed,
    color: Colors.onTertiaryFixed,
    fontWeight: '700',
    paddingHorizontal: 4,
  },
  speechesSection: {
    marginBottom: 16,
  },
  speechesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  speechesCount: {
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    fontWeight: '500',
  },
  speechItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  speechIconBox: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: Colors.primaryFixed,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  speechDetails: {
    flex: 1,
  },
  speechTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.onSurface,
    marginBottom: 2,
  },
  speechMeta: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
  },
  speechScoreCol: {
    alignItems: 'flex-end',
  },
  scorePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E0F7FA',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
  },
  scorePillText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#004D40',
  },
  gradeSubtitle: {
    fontSize: 10,
    color: Colors.secondary,
    fontWeight: '600',
    marginTop: 3,
  },
  emptyContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    borderStyle: 'dashed',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.onSurface,
    marginTop: 10,
  },
  emptySubtitle: {
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 18,
    maxWidth: 260,
  },
  emptyButton: {
    marginTop: 14,
    backgroundColor: Colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  emptyButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(19, 27, 46, 0.6)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 36,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  tokenTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.onSurface,
  },
  closeBtn: {
    padding: 4,
  },
  balanceCard: {
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    marginBottom: 16,
  },
  balanceLabel: {
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    fontWeight: '600',
  },
  balanceValue: {
    fontSize: 26,
    fontWeight: '800',
    color: Colors.primary,
    marginVertical: 4,
  },
  refreshRuleText: {
    fontSize: 11,
    color: Colors.onSurfaceVariant,
    lineHeight: 16,
  },
  countdownBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.surfaceContainer,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 9999,
    marginTop: 8,
  },
  countdownBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  packagesTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.onSurface,
    marginBottom: 10,
  },
  packagesList: {
    gap: 10,
  },
  packageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
    borderRadius: 12,
    padding: 14,
  },
  packageLeft: {},
  packageTokens: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.onSurface,
  },
  packagePrice: {
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    marginTop: 2,
  },
  buyBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 8,
    minWidth: 70,
    alignItems: 'center',
  },
  buyBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
