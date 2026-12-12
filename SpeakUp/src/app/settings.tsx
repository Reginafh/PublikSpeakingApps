import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BottomNavBar } from '../components/BottomNavBar';
import { Colors } from '../constants/designSystem';
import {
  ApiService,
  AuthSession,
  AuthStorage,
  LocalHistoryStorage,
} from '../services/api';
import { SpeechStorage, UserProfile } from '../services/speechStorage';

export default function SettingsScreen() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);

  // Profile fields
  const [displayName, setDisplayName] = useState('');
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);

  // Recording Preferences
  const [liveTelemetryEnabled, setLiveTelemetryEnabled] = useState(true);

  useEffect(() => {
    (async () => {
      const sess = await AuthStorage.getSession();
      setSession(sess);

      const prof = await SpeechStorage.getProfile(sess?.userId);
      // Compute overall average score from local user history if available
      if (sess?.userId) {
        const localHistory = await LocalHistoryStorage.getHistory(sess.userId);
        if (localHistory.length > 0) {
          const scores = localHistory
            .map((h) => {
              const m = (h.speech_review || '').match(/(?:Skor|Score|Nilai)[^\d]*(\d{1,3})/i);
              return m ? Math.min(100, Math.max(0, parseInt(m[1], 10))) : null;
            })
            .filter((s): s is number => s !== null);
          if (scores.length > 0) {
            prof.overallScore = Math.round(
              scores.reduce((a, b) => a + b, 0) / scores.length
            );
          }
        }
      }

      setProfile(prof);
      const resolvedName =
        sess?.name || prof.name || (sess?.email ? sess.email.split('@')[0] : 'Speaker');
      setDisplayName(resolvedName);
    })();
  }, []);

  const handleSaveProfileSettings = async () => {
    if (!displayName.trim()) {
      return Alert.alert('Nama Kosong', 'Nama profil tidak boleh kosong.');
    }

    setIsUpdatingProfile(true);
    try {
      const cleanName = displayName.trim();
      const uid = session?.userId;

      // 1. Update per-user local storage
      const currentProfile = await SpeechStorage.getProfile(uid);
      const updatedProfile = {
        ...currentProfile,
        name: cleanName,
        email: session?.email || currentProfile.email,
      };
      await SpeechStorage.saveProfile(updatedProfile, uid);
      setProfile(updatedProfile);

      // 2. If logged in, sync with Home.py /api/profile/settings
      if (uid) {
        await ApiService.updateProfileSettings({
          userId: uid,
          name: cleanName,
          notifications_enabled: notificationsEnabled,
          theme: 'light',
        });
        await AuthStorage.saveSession({
          ...session,
          name: cleanName,
        });
      }

      Alert.alert('Profil Diperbarui', 'Pengaturan profil berhasil disimpan.');
    } catch (err: any) {
      Alert.alert('Gagal Memperbarui Profil', err.message);
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  const handleResetData = () => {
    Alert.alert(
      'Hapus Riwayat Lokal?',
      'Semua riwayat latihan yang tersimpan di perangkat ini untuk akun kamu akan dihapus.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            await SpeechStorage.clearAll(session?.userId);
            if (session?.userId) {
              await AsyncStorage.removeItem(`@speakup_user_history_${session.userId}`);
              await AsyncStorage.removeItem(`@speakup_deleted_history_${session.userId}`);
            }
            Alert.alert('Berhasil', 'Riwayat lokal akun telah dibersihkan.', [
              { text: 'OK', onPress: () => router.replace('/Homepage') },
            ]);
          },
        },
      ]
    );
  };

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Apakah kamu yakin ingin keluar dari akun SpeakUp?', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await AuthStorage.clearSession();
          router.replace('/');
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Top Header */}
        <View style={styles.header}>
          <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
            <Ionicons name="arrow-back" size={22} color={Colors.onSurface} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Settings</Text>
          <View style={{ width: 32 }} />
        </View>

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {/* User Profile Card */}
            <View style={styles.profileCard}>
              <View style={styles.avatarLarge}>
                <Text style={styles.avatarText}>
                  {displayName ? displayName.charAt(0).toUpperCase() : 'S'}
                </Text>
              </View>
              <View style={styles.profileInfo}>
                <Text style={styles.profileName}>{displayName || 'Speaker'}</Text>
                <Text style={styles.profileEmail}>
                  {session?.email || profile?.email || ''}
                </Text>
                <View style={styles.streakRow}>
                  <Text style={styles.scoreTag}>
                    Avg Score: {profile?.overallScore ? `${profile.overallScore}/100` : '--/100'}
                  </Text>
                </View>
              </View>
            </View>

            {/* PROFILE & NOTIFICATIONS */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Profil &amp; Notifikasi</Text>

              <Text style={[styles.inputLabel, { marginTop: 10 }]}>Nama Tampilan</Text>
              <View style={styles.inputBox}>
                <Ionicons name="person-outline" size={18} color={Colors.outline} style={{ marginRight: 8 }} />
                <TextInput
                  style={styles.textInput}
                  placeholder="Nama kamu"
                  placeholderTextColor={Colors.outline}
                  value={displayName}
                  onChangeText={setDisplayName}
                />
              </View>

              <View style={styles.preferenceRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.prefTitle}>Notifikasi Latihan</Text>
                  <Text style={styles.prefDesc}>Pengingat latihan dan info promo token</Text>
                </View>
                <Switch
                  value={notificationsEnabled}
                  onValueChange={setNotificationsEnabled}
                  trackColor={{ false: Colors.surfaceContainer, true: Colors.primaryContainer }}
                  thumbColor="#FFFFFF"
                />
              </View>

              <TouchableOpacity
                style={styles.saveKeyBtn}
                onPress={handleSaveProfileSettings}
                disabled={isUpdatingProfile}
                activeOpacity={0.85}
              >
                {isUpdatingProfile ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="checkmark-circle-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.saveKeyBtnText}>Simpan Profil</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {/* PRACTICE PREFERENCES */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Preferensi Rekaman</Text>

              <View style={styles.preferenceRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.prefTitle}>Live Acoustic Waveform</Text>
                  <Text style={styles.prefDesc}>Tampilkan visualisasi gelombang suara saat merekam</Text>
                </View>
                <Switch
                  value={liveTelemetryEnabled}
                  onValueChange={setLiveTelemetryEnabled}
                  trackColor={{ false: Colors.surfaceContainer, true: Colors.primaryContainer }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>

            {/* ACCOUNT & DATA */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Data &amp; Akun</Text>

              <TouchableOpacity style={styles.actionRow} onPress={handleResetData}>
                <Ionicons name="trash-outline" size={20} color={Colors.onSurfaceVariant} />
                <Text style={styles.actionRowText}>Hapus Riwayat Lokal Akun</Text>
                <Ionicons name="chevron-forward" size={16} color={Colors.outline} />
              </TouchableOpacity>

              <View style={styles.preferenceDivider} />

              <TouchableOpacity style={styles.actionRow} onPress={handleSignOut}>
                <Ionicons name="log-out-outline" size={20} color={Colors.error} />
                <Text style={[styles.actionRowText, { color: Colors.error }]}>Keluar (Sign Out)</Text>
                <Ionicons name="chevron-forward" size={16} color={Colors.outline} />
              </TouchableOpacity>
            </View>

            <Text style={styles.versionFooter}>
              SpeakUp Vocal Intelligence
            </Text>
          </ScrollView>
        </KeyboardAvoidingView>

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
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.onSurface,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 110,
    gap: 16,
  },
  profileCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  avatarLarge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
  },
  profileInfo: {
    flex: 1,
  },
  profileName: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.onSurface,
  },
  profileEmail: {
    fontSize: 13,
    color: Colors.onSurfaceVariant,
    marginTop: 2,
  },
  streakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  scoreTag: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
    backgroundColor: Colors.surfaceContainerLow,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: Colors.surfaceContainerHigh,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.onSurface,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.onSurface,
    marginBottom: 6,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceContainerLow,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: Colors.surfaceContainer,
    marginBottom: 12,
  },
  textInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.onSurface,
  },
  saveKeyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primary,
    borderRadius: 12,
    paddingVertical: 12,
    gap: 8,
    marginTop: 10,
  },
  saveKeyBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  preferenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  prefTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.onSurface,
  },
  prefDesc: {
    fontSize: 12,
    color: Colors.onSurfaceVariant,
    marginTop: 2,
    paddingRight: 12,
  },
  preferenceDivider: {
    height: 1,
    backgroundColor: Colors.surfaceContainer,
    marginVertical: 8,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  actionRowText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: Colors.onSurface,
  },
  versionFooter: {
    textAlign: 'center',
    fontSize: 11,
    color: Colors.outline,
    marginTop: 8,
  },
});
