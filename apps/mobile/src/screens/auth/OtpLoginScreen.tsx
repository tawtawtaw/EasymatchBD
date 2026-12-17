import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { isValidEmail } from "@easymatch/shared";
import { AuthScreenHeader } from "../../components/AuthScreenHeader";
import { LanguageToggle } from "../../components/LanguageToggle";
import { tAuthLogin } from "../../i18n/messages";
import { getApiErrorMessage } from "../../lib/api-error";
import { isValidBangladeshPhone } from "../../lib/phone";
import { startAndroidSmsOtpCapture } from "../../lib/android-sms-otp";
import { sendEmailOtp, sendOtp, tryTrustedDeviceSignIn } from "../../services/auth";
import { useAuthStore } from "../../store/authStore";
import { useLocaleStore } from "../../store/localeStore";
import { colors } from "../../theme/colors";
import type { OtpLoginScreenProps } from "../../navigation/types";

type MemberChannel = "mobile" | "email";

function validatePhone(phone: string, copy: ReturnType<typeof tAuthLogin>): string | null {
  const trimmed = phone.trim();
  if (!trimmed) return copy.phoneRequired;
  if (!isValidBangladeshPhone(trimmed)) return copy.phoneInvalid;
  return null;
}

function validateEmail(email: string, copy: ReturnType<typeof tAuthLogin>): string | null {
  const trimmed = email.trim();
  if (!trimmed) return copy.emailRequired;
  if (!isValidEmail(trimmed)) return copy.emailInvalid;
  return null;
}

export default function OtpLoginScreen({ navigation }: OtpLoginScreenProps) {
  const locale = useLocaleStore((s) => s.locale);
  const copy = tAuthLogin(locale);
  const setFromAuthResponse = useAuthStore((s) => s.setFromAuthResponse);
  const [channel, setChannel] = useState<MemberChannel>("mobile");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [outsideBangladeshConfirmed, setOutsideBangladeshConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const useEmail = channel === "email";

  function switchChannel(next: MemberChannel) {
    setChannel(next);
    setError(null);
  }

  async function handleSendOtp() {
    if (useEmail) {
      const validationError = validateEmail(email, copy);
      if (validationError) {
        setError(validationError);
        return;
      }
    } else {
      const validationError = validatePhone(phone, copy);
      if (validationError) {
        setError(validationError);
        return;
      }
    }

    setLoading(true);
    setError(null);
    try {
      const trustedUser = await tryTrustedDeviceSignIn(
        useEmail ? { email: email.trim() } : { phone: phone.trim() },
      );
      if (trustedUser) {
        await setFromAuthResponse(trustedUser);
        return;
      }

      if (useEmail) {
        const result = await sendEmailOtp(email.trim(), outsideBangladeshConfirmed);
        navigation.navigate("OtpVerify", {
          email: result.email,
          devOtp: result.devOtp,
        });
        return;
      }

      await startAndroidSmsOtpCapture();
      const result = await sendOtp(phone.trim());
      navigation.navigate("OtpVerify", {
        phone: result.phone,
        devOtp: result.devOtp,
      });
    } catch (err) {
      setError(getApiErrorMessage(err, copy.sendOtpError));
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === "android" ? "height" : "padding"}
      >
        <LanguageToggle compact />

        <AuthScreenHeader subtitle={copy.subtitle} logoWidth={248} />

        <View style={styles.channelRow}>
          <Pressable
            style={[styles.channelButton, !useEmail && styles.channelButtonActive]}
            onPress={() => switchChannel("mobile")}
            disabled={loading}
          >
            <Text style={[styles.channelText, !useEmail && styles.channelTextActive]}>
              {copy.channelMobile}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.channelButton, useEmail && styles.channelButtonActive]}
            onPress={() => switchChannel("email")}
            disabled={loading}
          >
            <Text style={[styles.channelText, useEmail && styles.channelTextActive]}>
              {copy.channelEmail}
            </Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.title}>{useEmail ? copy.emailTitle : copy.title}</Text>
          <Text style={styles.hint}>{useEmail ? copy.emailHint : copy.hint}</Text>

          {useEmail ? (
            <>
              <Text style={styles.label}>{copy.emailLabel}</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder={copy.emailPlaceholder}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                style={styles.input}
                editable={!loading}
              />
              <Text style={styles.note}>{copy.emailExistingHint}</Text>
              <Pressable
                style={styles.rememberRow}
                onPress={() => setOutsideBangladeshConfirmed((current) => !current)}
                disabled={loading}
              >
                <View
                  style={[
                    styles.checkbox,
                    outsideBangladeshConfirmed && styles.checkboxChecked,
                  ]}
                >
                  {outsideBangladeshConfirmed ? (
                    <Text style={styles.checkmark}>✓</Text>
                  ) : null}
                </View>
                <Text style={styles.rememberText}>{copy.outsideBdConfirm}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.label}>{copy.mobileLabel}</Text>
              <TextInput
                value={phone}
                onChangeText={setPhone}
                placeholder="01712345678"
                keyboardType="phone-pad"
                autoComplete="tel"
                style={styles.input}
                editable={!loading}
              />
            </>
          )}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Pressable
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleSendOtp}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color={colors.white} />
            ) : (
              <Text style={styles.buttonText}>{copy.sendOtp}</Text>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.rose50,
  },
  container: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
  },
  channelRow: {
    flexDirection: "row",
    backgroundColor: "#f4f4f5",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#e4e4e7",
    padding: 4,
    marginBottom: 16,
  },
  channelButton: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: "center",
  },
  channelButtonActive: {
    backgroundColor: colors.white,
  },
  channelText: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.zinc600,
    textAlign: "center",
  },
  channelTextActive: {
    color: colors.zinc900,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.rose100,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    color: colors.zinc900,
  },
  hint: {
    marginTop: 8,
    fontSize: 14,
    lineHeight: 20,
    color: colors.zinc600,
  },
  label: {
    marginTop: 20,
    marginBottom: 8,
    fontSize: 13,
    fontWeight: "600",
    color: colors.zinc800,
  },
  input: {
    borderWidth: 1,
    borderColor: "#d4d4d8",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.zinc900,
    backgroundColor: colors.white,
  },
  note: {
    marginTop: 12,
    fontSize: 13,
    lineHeight: 18,
    color: colors.zinc600,
  },
  rememberRow: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  checkbox: {
    width: 22,
    height: 22,
    marginTop: 1,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.zinc500,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  checkboxChecked: {
    backgroundColor: colors.rose800,
    borderColor: colors.rose800,
  },
  checkmark: {
    color: colors.white,
    fontSize: 14,
    fontWeight: "700",
  },
  rememberText: {
    flex: 1,
    color: colors.zinc800,
    fontSize: 14,
    lineHeight: 20,
  },
  error: {
    marginTop: 12,
    color: colors.red600,
    fontSize: 13,
  },
  button: {
    marginTop: 20,
    backgroundColor: colors.rose800,
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: "center",
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonText: {
    color: colors.white,
    fontSize: 16,
    fontWeight: "700",
  },
});
